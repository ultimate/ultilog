import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { TurnsPage } from "../../app/components/logbook/pages/TurnsPage";
import { applyTurnAction, reconcileTurns } from "../../app/domain/logbook/turns";
import { sampleLogSheets } from "../fixtures/logbook";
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
    const button = (text: string) => root.findAllByType("button").find((node) => node.children.includes(text))!;
    await act(async () => { button(action === "split" ? "turns.split" : "turns.boundary").props.onClick(); });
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
});
