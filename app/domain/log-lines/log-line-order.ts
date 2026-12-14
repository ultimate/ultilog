import { withSheetDate, type SheetDates } from "./sheet-date";
import type { LogLine } from "../../models/logbook";

export function sortLogLinesByTime(lines: LogLine[], route?: SheetDates) {
  return [...lines].sort((left, right) => lineTimeValue(left, route) - lineTimeValue(right, route));
}

export function linesAfterSave(lines: LogLine[], saved: LogLine, route?: SheetDates) {
  const previous = lines.find(line => line.id === saved.id);
  if (!previous) return sortLogLinesByTime([...lines, saved], route);

  const updated = lines.map(line => line.id === saved.id ? saved : line);
  // A sheet may have a custom order. Equivalent timezone formats also represent the same instant.
  return lineTimeValue(previous, route) === lineTimeValue(saved, route) ? updated : sortLogLinesByTime(updated, route);
}

function lineTimeValue(input: LogLine, route?: SheetDates) {
  const line = withSheetDate(input, route);
  const timestamp = Date.parse(line.time);
  if (Number.isFinite(timestamp)) return timestamp;

  const time = line.time.match(/^(\d{1,2}):(\d{2})/);
  if (time) return Number(time[1]) * 60 + Number(time[2]);

  return Number.MAX_SAFE_INTEGER;
}
