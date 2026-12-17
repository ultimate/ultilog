import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CrewManagerPage } from "../../app/components/logbook/pages/CrewManagerPage";
import { defaultCrewForm } from "../../app/components/logbook/forms";
import { I18nProvider } from "../../app/lib/i18n";
import { emptyTurnState } from "../../app/models/turn";
import { applyTurnAction, reconcileTurns, turnPortions } from "../../app/domain/logbook/turns";
import type { LogSheet, PersistedLogbook } from "../../app/models/logbook";

const member = { ...defaultCrewForm, id: "crew", name: "Sailor" };
function sheet(id: string, day: string): LogSheet {
  return { id, title: id, status: "Draft", boatId: "boat", route: { from: "A", to: "B", departed: day ? `${day}T08:00:00+02:00` : "", arrived: day ? `${day}T18:00:00+02:00` : "" }, crew: [{ ...member, embarkationDateTime: "", disembarkationDateTime: "", embarkationPosition: "", disembarkationPosition: "" }], technicalChecks: [], lines: [] };
}
function render(sheets: LogSheet[], turnState = reconcileTurns(sheets, emptyTurnState()), motionStationaryThresholdNm = 0.1) {
  const logbook: PersistedLogbook = { boats: [], crewMembers: [member], sheets, turnState };
  const html = renderToStaticMarkup(<I18nProvider><CrewManagerPage
    motionStationaryThresholdNm={motionStationaryThresholdNm} logbook={logbook} crewForm={member} selectedCrewIndex={0}
    crewAssignments={[{ member, sheets: sheets.filter(s => s.crew.some(c => c.id === member.id)).map(sheet => ({ sheet, isSkipper: true })) }]}
    defaultPageSize={25} setCrewForm={vi.fn()} pushAppPath={vi.fn()}
  /></I18nProvider>);
  return html.slice(html.indexOf('<article class="info-card wide-field"'));
}

describe("CrewManagerPage turn groups", () => {
  it("renders collapsed turn details with sheets in date order and skipper roles", () => {
    const html = render([sheet("Later", "2026-07-13"), sheet("Earlier", "2026-07-12")]);
    expect(html.match(/<details>/g)).toHaveLength(1);
    expect(html).not.toContain("<details open");
    expect(html.indexOf("Earlier</strong>")).toBeLessThan(html.indexOf("Later</strong>"));
    expect(html).toContain("⭐ Skipper");
    expect(html).toContain("12/07/2026");
  });

  it("excludes a shared sheet from portions where the member was not aboard", () => {
    const shared = sheet("Shared passage", "2026-07-12");
    shared.crew[0].disembarkationDateTime = "2026-07-12T12:00:00+02:00";
    const other = sheet("Other crew only", "2026-07-12");
    other.crew = [];
    const sheets = [shared, other];
    const initial = reconcileTurns(sheets);
    const state = applyTurnAction(sheets, initial, { action: "split", turnId: initial.turns[0].id, at: "2026-07-12T10:00:00Z" });
    state.turns[0].name = "Participating";
    state.turns[1].name = "After departure";
    const html = render(sheets, state);
    expect(html.match(/<details>/g)).toHaveLength(1);
    expect(html).toContain("Participating");
    expect(html).not.toContain("After departure");
    expect(html).not.toContain("Other crew only");
  });

  it("honors corrected crew membership saved with a custom motion threshold", () => {
    const shared = sheet("Corrected shared passage", "2026-07-12");
    const sheets = [shared];
    const initial = reconcileTurns(sheets);
    const split = applyTurnAction(sheets, initial, { action: "split", turnId: initial.turns[0].id, at: "2026-07-12T10:00:00Z" });
    split.turns.forEach((turn) => { turn.nameMode = "manual"; });
    split.turns[0].name = "Excluded by correction";
    split.turns[1].name = "Included by correction";
    const threshold = 2;
    const portions = turnPortions(shared, split, threshold).map((portion, index) => ({ ...portion, crewIds: index === 0 ? [] : [member.id] }));
    const corrected = applyTurnAction(sheets, split, { action: "correct", sheetId: shared.id, portions }, threshold);

    const html = render(sheets, corrected, threshold);
    expect(html.match(/<details>/g)).toHaveLength(1);
    expect(html).not.toContain("Excluded by correction");
    expect(html).toContain("Included by correction");
    // A changed preference invalidates the saved allocation and restores inferred membership.
    expect(render(sheets, corrected, 0.1).match(/<details>/g)).toHaveLength(2);
  });

  it("retains undated assignments outside turn details", () => {
    const html = render([sheet("Undated passage", ""), sheet("Dated passage", "2026-07-12")]);
    expect(html.indexOf("Undated passage</strong>")).toBeGreaterThan(html.indexOf("</details>"));
    expect(html).toContain("Dated passage</strong>");
  });

  // ../../docs/full-user-journey-test-plan.md#uj-15-10-01
  it.each([["00:00", false], ["00:01", true]] as const)(
    "UJ-15-10-01 displays a local arrival at %s on the correct day",
    (time, includesArrivalDay) => {
      const passage = sheet("Midnight passage", "2026-07-04");
      passage.route.arrived = `2026-07-05T${time}:00+02:00`;
      const html = render([passage]);
      expect(html).toContain("04/07/2026");
      expect(html.includes("05/07/2026")).toBe(includesArrivalDay);
    },
  );

  it("handles profiles without participating turns", () => {
    expect(render([])).toContain("No dated turns yet.");
  });
});
