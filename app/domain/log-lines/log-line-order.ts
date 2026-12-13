import type { LogLine } from "../../models/logbook";

export function sortLogLinesByTime(lines: LogLine[]) {
  return [...lines].sort((left, right) => lineTimeValue(left) - lineTimeValue(right));
}

export function linesAfterSave(lines: LogLine[], saved: LogLine) {
  const previous = lines.find(line => line.id === saved.id);
  if (!previous) return sortLogLinesByTime([...lines, saved]);

  const updated = lines.map(line => line.id === saved.id ? saved : line);
  // A sheet may have a custom order. Equivalent timezone formats also represent the same instant.
  return lineTimeValue(previous) === lineTimeValue(saved) ? updated : sortLogLinesByTime(updated);
}

function lineTimeValue(line: LogLine) {
  const timestamp = Date.parse(line.time);
  if (Number.isFinite(timestamp)) return timestamp;

  const time = line.time.match(/^(\d{1,2}):(\d{2})/);
  if (time) return Number(time[1]) * 60 + Number(time[2]);

  return Number.MAX_SAFE_INTEGER;
}
