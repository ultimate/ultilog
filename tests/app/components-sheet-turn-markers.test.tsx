import { act, create } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { SheetTurnMarkers, sheetTurnMarkerSegments, type SheetTurnMarker } from "../../app/components/logbook/SheetTurnMarkers";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const markers: SheetTurnMarker[] = [
  { id: "early", name: "Early turn", description: "Early turn · 1/2", colorIndex: 0 },
  { id: "late", name: "Late turn", description: "Late turn · 2/2", colorIndex: 1 },
];

describe("sheet turn markers", () => {
  it("splits the combined sheet into equal halves in table date order", () => {
    expect(sheetTurnMarkerSegments(markers, false).map(({ marker, top, height }) => [marker.id, top, height]))
      .toEqual([["early", 0, .5], ["late", .5, .5]]);
    expect(sheetTurnMarkerSegments(markers, true).map(({ marker, top, height }) => [marker.id, top, height]))
      .toEqual([["late", 0, .5], ["early", .5, .5]]);
    expect(sheetTurnMarkerSegments(markers.slice(0, 1), false)[0].height).toBe(1);
    expect(sheetTurnMarkerSegments([], false)).toEqual([]);
    expect(markers[0].id).toBe("early");
  });

  it("measures both rows, responds to resize, filters on click and cleans up", async () => {
    let resize: () => void = () => {};
    const disconnect = vi.fn();
    const observe = vi.fn();
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    vi.stubGlobal("window", { addEventListener, removeEventListener });
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resize = callback; }
      observe = observe;
      disconnect = disconnect;
    });
    const first = { dataset: { turnMarker: "late" }, getBoundingClientRect: () => ({ top: 10, bottom: 70 }) };
    const continuation = { dataset: { turnMarker: "late" }, getBoundingClientRect: () => ({ top: 70, bottom: 230 }) };
    const following = { dataset: { turnMarker: "early" }, getBoundingClientRect: () => ({ top: 230, bottom: 290 }) };
    const table = { querySelectorAll: () => [first, continuation, following] };
    const cell = { clientHeight: 120, clientTop: 0, closest: () => table,
      contains: (node: unknown) => node === first, getBoundingClientRect: () => ({ top: 10 }) };
    const onSelect = vi.fn();
    let renderer: ReturnType<typeof create> | undefined;
    try {
      await act(async () => {
        renderer = create(<SheetTurnMarkers markers={markers} descending onSelect={onSelect} />, { createNodeMock: element => element.type === "td" ? cell : null });
      });
      expect(observe).toHaveBeenCalledWith(cell);
      expect(renderer!.root.findByType("td").props.rowSpan).toBe(2);
      expect(renderer!.root.findByProps({ className: "sheet-turn-marker-rail" }).props.style.height).toBe(120);
      expect(renderer!.root.findByProps({ className: "sheet-turn-group-label" }).props.style).toEqual({ top: 0, height: 220 });
      expect(renderer!.root.findByProps({ className: "sheet-turn-group-label" }).findByType("span").children).toEqual(["Late turn"]);
      expect(renderer!.root.findByProps({ "data-turn-marker": "late" }).props.style).toEqual({ top: "0%", height: "50%" });
      expect(renderer!.root.findByProps({ "data-turn-marker": "late" }).props["aria-hidden"]).toBe("true");
      expect(renderer!.root.findAllByType("button")).toHaveLength(1);
      await act(async () => renderer!.root.findAllByType("button")[0].props.onClick());
      expect(onSelect).toHaveBeenCalledWith("late");
      cell.clientHeight = 200;
      await act(async () => resize());
      expect(renderer!.root.findByProps({ className: "sheet-turn-marker-rail" }).props.style.height).toBe(200);
    } finally {
      await act(async () => renderer?.unmount());
      vi.unstubAllGlobals();
    }
    expect(disconnect).toHaveBeenCalled();
    expect(removeEventListener.mock.calls).toHaveLength(addEventListener.mock.calls.length);
    expect(removeEventListener).toHaveBeenCalledWith("resize", addEventListener.mock.calls[0][1]);
  });
});
