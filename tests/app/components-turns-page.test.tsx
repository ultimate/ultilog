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
    const boatChoice = choices.find((node) => node.props.value !== "custom" && JSON.stringify(node.parent!.findByType("strong").children).includes("turns.boatChange"));
    expect(boatChoice).toBeDefined();
    expect(JSON.stringify(boatChoice!.parent!.findByType("strong").children)).toContain("turns.gap");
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
    const button = (text: string) => root.findAllByType("button").find(node => node.children.includes(text))!;
    await act(async () => button("turns.rename").props.onClick());
    expect(root.findAllByProps({ className: "info-card turn-editor" })).toHaveLength(0);
    const nameInput = () => root.findByProps({ "aria-label": "turns.name" });
    expect(nameInput().parent!.type).toBe("h2");
    expect(nameInput().props.autoFocus).toBe(true);
    await act(async () => nameInput().props.onChange({ target: { value: "Discard me" } }));
    await act(async () => button("turns.cancel").props.onClick());
    expect(onMutate).not.toHaveBeenCalled();
    expect(root.findAllByProps({ className: "turn-name-editor" })).toHaveLength(0);
    await act(async () => button("turns.rename").props.onClick());
    await act(async () => root.findByType("form").props.onKeyDown({ key: "Escape", preventDefault() {} }));
    expect(root.findAllByProps({ className: "turn-name-editor" })).toHaveLength(0);
    await act(async () => button("turns.rename").props.onClick());
    await act(async () => nameInput().props.onChange({ target: { value: "Coastal week" } }));
    await act(async () => root.findByType("form").props.onSubmit({ preventDefault() {} }));
    expect(onMutate).toHaveBeenCalledExactlyOnceWith({ action: "rename", turnId: book.turnState!.turns[0].id, name: "Coastal week", automatic: false });
    expect(root.findAllByProps({ className: "turn-name-editor" })).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

});
