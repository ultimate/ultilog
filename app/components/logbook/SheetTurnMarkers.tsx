import { useLayoutEffect, useRef, useState } from "react";

export type SheetTurnMarker = {
  id: string;
  name: string;
  description: string;
  colorIndex: number;
};

// Fractions describe visual sheet ownership, deliberately independent of time.
export function sheetTurnMarkerSegments(markers: SheetTurnMarker[], descending: boolean) {
  const ordered = descending ? markers.slice().reverse() : markers;
  return ordered.map((marker, index) => ({ marker, top: index / ordered.length, height: 1 / ordered.length }));
}

export function SheetTurnMarkers({ markers, descending, onSelect }: {
  markers: SheetTurnMarker[];
  descending: boolean;
  onSelect: (id: string) => void;
}) {
  const cellRef = useRef<HTMLTableCellElement>(null);
  const [height, setHeight] = useState(0);
  const [labels, setLabels] = useState<{ id: string; top: number; height: number }[]>([]);
  useLayoutEffect(() => {
    const cell = cellRef.current;
    if (!cell) return;
    const measure = () => {
      setHeight(cell.clientHeight);
      const table = cell.closest?.("table");
      if (!table) return;
      const segments = Array.from(table.querySelectorAll<HTMLElement>("[data-turn-marker]"));
      const nextLabels: { id: string; top: number; height: number }[] = [];
      for (let index = 0; index < segments.length;) {
        const first = segments[index];
        let end = index;
        while (end + 1 < segments.length && segments[end + 1].dataset.turnMarker === first.dataset.turnMarker &&
          Math.abs(segments[end].getBoundingClientRect().bottom - segments[end + 1].getBoundingClientRect().top) < 12) end++;
        if (cell.contains(first)) {
          const top = first.getBoundingClientRect().top;
          nextLabels.push({ id: first.dataset.turnMarker!, top: top - cell.getBoundingClientRect().top - cell.clientTop,
            height: segments[end].getBoundingClientRect().bottom - top });
        }
        index = end + 1;
      }
      setLabels(previous => JSON.stringify(previous) === JSON.stringify(nextLabels) ? previous : nextLabels);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(cell);
    const table = cell.closest?.("table");
    if (table) observer?.observe(table);
    window.addEventListener("resize", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measure); };
  }, [markers, descending, height]);

  return <td ref={cellRef} rowSpan={2} className="sheet-turn-marker-cell">
    <div className="sheet-turn-marker-rail" style={{ height: height || "100%" }}>
      {sheetTurnMarkerSegments(markers, descending).map(({ marker, top, height: fraction }) =>
        <span key={marker.id} data-turn-marker={marker.id} aria-hidden="true" className={`sheet-turn-marker turn-color-${marker.colorIndex % 2}`}
          style={{ top: `${top * 100}%`, height: `${fraction * 100}%` }}
        />)}
      {labels.map(label => {
        const marker = markers.find(marker => marker.id === label.id);
        if (!marker) return null;
        return <button key={`label-${label.id}`} type="button" className="sheet-turn-group-label"
          style={{ top: label.top, height: label.height }} aria-label={marker.description} title={marker.description}
          onClick={() => onSelect(marker.id)}><span>{marker.name}</span></button>;
      })}
    </div>
  </td>;
}
