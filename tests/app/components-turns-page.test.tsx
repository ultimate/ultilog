import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { TurnsPage } from "../../app/components/logbook/pages/TurnsPage";
import { applyTurnAction, describeTurns, reconcileTurns } from "../../app/domain/logbook/turns";
import { sampleBoats, sampleLogSheets } from "../fixtures/logbook";
import type { PersistedLogbook } from "../../app/models/logbook";

vi.mock("../../app/lib/i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("../../app/lib/DateTimeFormatProvider", () => ({ useDateTimeFormat: () => ({ formatDateTime: (value: string) => value }) }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function logbook(): PersistedLogbook {
  const sheets = [
    ["first", "2026-07-12T08:00:00+02:00", "2026-07-12T14:00:00+02:00"],
    ["second", "2026-07-12T15:00:00+03:00", "2026-07-12T17:00:00+03:00"],
  ].map(([id, departed, arrived]) => ({
    ...structuredClone(sampleLogSheets[0]), id, boatId: "boat", lines: [], crew: [],
    route: { from: "", to: "", departed, arrived },
  }));
  return { sheets, boats: [], crewMembers: [], turnState: reconcileTurns(sheets) };
}

describe("turn boundary editor timezone", () => {
  it.each(["split", "boundary"] as const)("keeps the opened %s offset when edits cross into a differently-offset sheet", async (action) => {
    const book = logbook();
    if (action === "boundary") book.turnState = applyTurnAction(book.sheets, book.turnState!, {
      action: "split", turnId: book.turnState!.turns[0].id, at: "2026-07-12T10:00:00Z",
    });
    const onMutate = vi.fn(async () => {});
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<TurnsPage logbook={book} now={0} threshold={0.1} onSheets={vi.fn()} onSheet={vi.fn()} onMutate={onMutate} />);
    });
    const root = renderer.root;
    const displayedTimes = root.findAllByType("p").flatMap(node => node.children).filter(child => typeof child === "string").join(" ");
    expect(displayedTimes).toContain("UTC+02:00");
    expect(displayedTimes).toContain("UTC+03:00");
    const button = (text: string) => root.findAllByType("button").find((node) => node.children.includes(text))!;
    await act(async () => { button(action === "split" ? "turns.split" : "turns.boundary").props.onClick(); });
    if (action === "split") {
      await act(async () => root.findByProps({ type: "radio", value: "custom" }).props.onChange());
      await act(async () => root.findByType("form").props.onSubmit({ preventDefault() {} }));
    }
    const input = () => root.findByProps({ type: "datetime-local" });
    expect(input().props.value).toBe("2026-07-12T12:00");
    await act(async () => { input().props.onChange({ target: { value: "2026-07-12T15:00" } }); });
    expect(input().props.value).toBe("2026-07-12T15:00");
    expect(input().parent!.children.join("")).toContain("UTC+02:00");
    // A second edit must also keep the originally selected offset.
    await act(async () => { input().props.onChange({ target: { value: "2026-07-12T15:30" } }); });
    expect(input().props.value).toBe("2026-07-12T15:30");
    await act(async () => { root.findByType("form").props.onSubmit({ preventDefault() {} }); });
    await act(async () => { root.findByType("form").props.onSubmit({ preventDefault() {} }); });
    expect(onMutate).toHaveBeenCalledWith(expect.objectContaining({ action, at: "2026-07-12T13:30:00.000Z" }));
    await act(async () => renderer.unmount());
  });
  it("offers crew, boat and gap candidates before entering a time and retains the selection", async () => {
    const book = logbook();
    book.sheets[0].crew = [{ ...structuredClone(sampleLogSheets[0].crew[0]), id: "leaving", name: "Departing crew", embarkationDateTime: "2026-07-12T08:00:00+02:00", disembarkationDateTime: "2026-07-12T10:00:00+02:00" }];
    book.sheets.push({ ...structuredClone(book.sheets[1]), id: "third", boatId: "other-boat", route: { from: "", to: "", departed: "2026-07-15T15:00:00+03:00", arrived: "2026-07-15T18:00:00+03:00" } });
    const detected = reconcileTurns(book.sheets);
    book.turnState = applyTurnAction(book.sheets, detected, { action: "merge", turnId: detected.turns[0].id, nextId: detected.turns[1].id, name: "Combined" });
    const onMutate = vi.fn(async () => {});
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<TurnsPage logbook={book} now={0} threshold={0.1} onSheets={vi.fn()} onSheet={vi.fn()} onMutate={onMutate} />); });
    const root = renderer.root;
    const button = (text: string) => root.findAllByType("button").find((node) => node.children.includes(text))!;
    await act(async () => button("turns.split").props.onClick());
    expect(root.findAllByProps({ type: "datetime-local" })).toHaveLength(0);
    expect(button("turns.continue").props.disabled).toBe(true);
    const choices = root.findAllByProps({ type: "radio" });
    expect(choices.length).toBeGreaterThanOrEqual(3);
    const nodeText = (node: import("react-test-renderer").ReactTestInstance): string => node.children.map(child => typeof child === "string" ? child : nodeText(child)).join("");
    const table = root.findByProps({ className: "turn-split-table" });
    expect(table.type).toBe("table");
    expect(table.findByType("thead").findAllByType("th").map(nodeText)).toEqual([
      "turns.selectorColumn", "turns.dateTimeColumn", "turns.sheetColumn", "turns.reasonColumn",
    ]);
    const rows = table.findByType("tbody").findAllByType("tr");
    expect(rows.length).toBe(choices.length - 1);
    for (const row of rows) {
      expect(row.props.className).toBe("turn-suggestion");
      expect(row.findAllByType("td")).toHaveLength(4);
      expect(row.findAllByType("input")).toHaveLength(1);
      expect(row.findAllByType("ul")).toHaveLength(1);
      expect(row.findByType("ul").findAllByType("li").length).toBeGreaterThan(0);
      expect(row.findAllByType("strong")).toHaveLength(0);
      expect(row.findByType("input").props["aria-label"]).not.toMatch(/\bturns\.suggestion\b/);
      const accessibleName = row.findByType("input").props["aria-label"];
      for (const cell of row.findAllByType("td").slice(1, 3)) expect(accessibleName).toContain(nodeText(cell));
      for (const reason of row.findByType("ul").findAllByType("li")) expect(accessibleName).toContain(nodeText(reason));
    }
    const boatChoice = choices.find(node => node.props.value !== "custom" && node.props["aria-label"].includes("turns.boatChange"));
    expect(boatChoice).toBeDefined();
    expect(boatChoice!.props["aria-label"]).toContain("turns.gap");
    const boatRow = rows.find(row => row.findByType("input").props.value === boatChoice!.props.value)!;
    expect(nodeText(boatRow.findByType("ul"))).toContain("turns.boatChange");
    expect(nodeText(boatRow.findByType("ul"))).toContain("turns.gap");
    const customChoice = root.findByProps({ type: "radio", value: "custom" });
    expect(customChoice.parent!.type).toBe("label");
    expect(table.findAllByProps({ value: "custom" })).toHaveLength(0);
    const selectedKey = boatChoice!.props.value;
    await act(async () => boatChoice!.props.onChange());
    await act(async () => root.findByType("form").props.onSubmit({ preventDefault() {} }));
    expect(root.findByProps({ type: "datetime-local" }).props.value).toBe("2026-07-15T15:00");
    expect(root.findByProps({ type: "datetime-local" }).parent!.children.join("")).toContain("UTC+03:00");
    await act(async () => root.findByType("form").props.onSubmit({ preventDefault() {} }));
    expect(root.findByProps({ "aria-live": "polite" }).findAllByType("p")).toHaveLength(2);
    expect(root.findByProps({ "aria-live": "polite" }).findAllByType("p").some(node => node.children.some(child => typeof child === "string" && child.includes("UTC+03:00")))).toBe(true);
    expect(onMutate).not.toHaveBeenCalled();
    await act(async () => button("turns.changeChoice").props.onClick());
    expect(root.findAllByProps({ type: "radio" }).find(node => node.props.value === selectedKey)?.props.checked).toBe(true);
    await act(async () => button("turns.cancel").props.onClick());
    expect(root.findAllByProps({ className: "info-card turn-editor" })).toHaveLength(0);
    expect(onMutate).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("renames at the heading with direct save, cancellation and escape", async () => {
    const book = logbook();
    const onMutate = vi.fn(async () => {});
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<TurnsPage logbook={book} now={0} threshold={0.1} onSheets={vi.fn()} onSheet={vi.fn()} onMutate={onMutate} />); });
    const root = renderer.root;
    await act(async () => root.findByProps({ className: "inline-value-button turn-title-button" }).props.onClick());
    expect(root.findAllByProps({ className: "info-card turn-editor" })).toHaveLength(0);
    const nameInput = () => root.findByProps({ "aria-label": "turns.name" });
    expect(nameInput().parent!.type).toBe("span");
    expect(nameInput().parent!.parent!.type).toBe("h2");
    expect(nameInput().parent!.props.className).toBe("inline-value-editor inline-value-editor-title");
    expect(root.findAllByProps({ className: "turn-details" })).toHaveLength(0);
    expect(nameInput().props.autoFocus).toBe(true);
    await act(async () => nameInput().props.onChange({ target: { value: "Discard me" } }));
    await act(async () => root.findByProps({ "aria-label": "details.cancelChange" }).props.onClick());
    expect(onMutate).not.toHaveBeenCalled();
    expect(root.findAllByProps({ className: "turn-name-editor" })).toHaveLength(0);
    await act(async () => root.findByProps({ className: "inline-value-button turn-title-button" }).props.onClick());
    await act(async () => root.findByType("form").props.onKeyDown({ key: "Escape", preventDefault() {} }));
    expect(root.findAllByProps({ className: "turn-name-editor" })).toHaveLength(0);
    await act(async () => root.findByProps({ className: "inline-value-button turn-title-button" }).props.onClick());
    await act(async () => nameInput().props.onChange({ target: { value: "Coastal week" } }));
    expect(root.findByProps({ "aria-label": "details.approveChange" }).props.type).toBe("submit");
    expect(root.findByProps({ className: "inline-value-actions" }).findAllByType("button")).toHaveLength(2);
    await act(async () => root.findByType("form").props.onSubmit({ preventDefault() {} }));
    expect(root.findAllByProps({ className: "turn-details" })).toHaveLength(0);
    expect(onMutate).toHaveBeenCalledExactlyOnceWith({ action: "rename", turnId: book.turnState!.turns[0].id, name: "Coastal week", automatic: false });
    expect(root.findAllByProps({ className: "turn-name-editor" })).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("keeps grouped statistics visible while only the logsheets arrow folds and navigation calls back", async () => {
    const book = logbook();
    book.boats = [{ ...structuredClone(sampleBoats[0]), id: "boat", name: "Test yacht" }];
    const member = { ...structuredClone(sampleLogSheets[0].crew[0]), id: "crew", name: "Test sailor",
      embarkationDateTime: book.sheets[0].route.departed, disembarkationDateTime: book.sheets[1].route.arrived };
    book.crewMembers = [member];
    book.sheets.forEach(sheet => { sheet.crew = [member]; });
    book.sheets[0].lines = [
      { ...structuredClone(sampleLogSheets[0].lines[0]), id: "departure", time: book.sheets[0].route.departed, logNm: 0, sailMiles: 0, motorMiles: 0, engineHours: {} },
      { ...structuredClone(sampleLogSheets[0].lines[0]), id: "arrival", time: book.sheets[0].route.arrived, logNm: 12, sailMiles: 8, motorMiles: 4, engineHours: { main: 0.5 } },
    ];
    const onSheets = vi.fn(), onSheet = vi.fn(), onMutate = vi.fn(async () => {});
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<TurnsPage logbook={book} now={0} threshold={0.1} onSheets={onSheets} onSheet={onSheet} onMutate={onMutate} />); });
    const root = renderer.root;
    const text = (node: import("react-test-renderer").ReactTestInstance): string => node.children.map(child => typeof child === "string" ? child : text(child)).join("");
    const summary = root.findByProps({ className: "turn-summary" });
    expect(summary.type).toBe("dl");
    expect(summary.findAll(node => typeof node.props.className === "string" && node.props.className.split(" ").includes("turn-info-group"))).toHaveLength(4);
    expect(text(summary)).toContain("Test yacht");
    expect(text(summary)).toContain("1 – Test sailor");
    const values = summary.findAllByType("dd");
    expect(text(values[2])).toBe("turns.totalLabel: 12 nm · details.sail: 8 nm · details.motor: 4 nm");
    expect(text(values[3])).toBe("turns.recordedTime: 8h 00m · dashboard.inMotion: 6h 00m · turns.motorHours: 0h 30m");
    expect(root.findAllByProps({ className: "turn-details" })).toHaveLength(0);
    expect(root.findAllByType("button").some(node => node.children.includes("turns.rename"))).toBe(false);
    const row = root.findByProps({ className: "turn-sheets-row" });
    expect(text(row)).toContain("crew.logSheets: 2");
    const expand = () => row.findAllByType("button").at(-1)!;
    expect(expand().props["aria-label"]).toBe("turns.expand");
    expect(expand().props["aria-expanded"]).toBe(false);
    await act(async () => expand().props.onClick());
    expect(expand().props["aria-label"]).toBe("turns.collapse");
    expect(expand().props["aria-expanded"]).toBe(true);
    expect(root.findAllByProps({ className: "turn-name-editor" })).toHaveLength(0);
    const details = root.findByProps({ className: "turn-details" });
    expect(details.props.id).toBe(expand().props["aria-controls"]);
    expect(details.findAllByType("dl")).toHaveLength(0);
    await act(async () => details.findAllByProps({ className: "turn-sheet-button" })[0].props.onClick());
    expect(onSheet).toHaveBeenCalledExactlyOnceWith("first");
    await act(async () => row.findByProps({ "aria-label": "turns.viewSheets" }).props.onClick());
    expect(onSheets).toHaveBeenCalledExactlyOnceWith(book.turnState!.turns[0].id);
    await act(async () => root.findByProps({ className: "inline-value-button turn-title-button" }).props.onClick());
    expect(root.findAllByProps({ className: "turn-details" })).toHaveLength(1);
    await act(async () => root.findByType("form").props.onKeyDown({ key: "Escape", preventDefault() {} }));
    expect(root.findAllByProps({ className: "turn-details" })).toHaveLength(1);
    await act(async () => expand().props.onClick());
    expect(root.findAllByProps({ className: "turn-details" })).toHaveLength(0);
    expect(text(root.findByProps({ className: "turn-summary" }))).toContain("1 – Test sailor");
    expect(onMutate).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it.each([
    { name: "exact allocations", crew: false, mileage: false, duration: false },
    { name: "crew only", crew: true, mileage: false, duration: false },
    { name: "mileage only", crew: false, mileage: true, duration: false },
    { name: "duration only", crew: false, mileage: false, duration: true },
    { name: "all categories", crew: true, mileage: true, duration: true },
  ])("marks only the estimated rows for $name while collapsed", async ({ crew, mileage, duration }) => {
    const book = logbook();
    book.sheets = [book.sheets[0]];
    const sheet = book.sheets[0];
    const member = { ...structuredClone(sampleLogSheets[0].crew[0]), id: "crew", name: "Test sailor",
      embarkationDateTime: crew ? "" : sheet.route.departed,
      disembarkationDateTime: crew ? "" : sheet.route.arrived };
    sheet.crew = [member];
    book.crewMembers = [member];
    // A fixed position and unchanged log isolate sail-mile estimates from motion time.
    sheet.lines = [
      { ...structuredClone(sampleLogSheets[0].lines[0]), id: "departure", time: sheet.route.departed,
        logNm: 0, sailMiles: 0, motorMiles: 0, engineHours: {} },
      { ...structuredClone(sampleLogSheets[0].lines[0]), id: "arrival", time: sheet.route.arrived,
        logNm: 0, sailMiles: mileage ? 12 : 0, motorMiles: 0, engineHours: duration ? { main: 0.5 } : {} },
    ];
    book.turnState = reconcileTurns(book.sheets);
    book.turnState = applyTurnAction(book.sheets, book.turnState, {
      action: "split", turnId: book.turnState.turns[0].id, at: "2026-07-12T09:00:00Z",
    });
    const descriptions = describeTurns(book.sheets, book.turnState, 0, 0.1);
    expect(descriptions).toHaveLength(2);
    for (const turn of descriptions) expect(turn.portions[0]).toMatchObject({
      estimatedCrew: crew, estimatedMileage: mileage, estimatedDuration: duration,
    });
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<TurnsPage logbook={book} now={0} threshold={0.1} onSheets={vi.fn()} onSheet={vi.fn()} onMutate={vi.fn(async () => {})} />); });
    const root = renderer.root;
    const hasClass = (node: import("react-test-renderer").ReactTestInstance, name: string) =>
      typeof node.props.className === "string" && node.props.className.split(" ").includes(name);
    for (const card of root.findAllByType("article")) {
      expect(card.findAllByProps({ className: "turn-details" })).toHaveLength(0);
      expect(card.findAllByType("p").some(node => node.children.includes("turns.estimated"))).toBe(false);
      for (const [row, estimated] of [["crew", crew], ["mileage", mileage], ["duration", duration]] as const) {
        const group = card.find(node => hasClass(node, `turn-${row}-info`));
        const markers = group.findByType("dd").findAll(node => hasClass(node, "turn-estimate-marker"));
        expect(markers).toHaveLength(estimated ? 1 : 0);
        for (const marker of markers) {
          expect(marker.type).toBe("span");
          expect(marker.children).toContain("turns.estimated");
        }
      }
      expect(card.findAll(node => hasClass(node, "turn-estimate-marker"))).toHaveLength(Number(crew) + Number(mileage) + Number(duration));
    }
    await act(async () => renderer.unmount());
  });

});
