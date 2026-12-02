import type { LogSheet } from "../../models/logbook";
import { sheetInterval, turnTime } from "./turns";

type TimeEdge = "start" | "end";

/** Select sheet evidence at the instant, using the departing sheet for end times. */
export function turnSheetOffset(
  sheets: readonly LogSheet[],
  at: string,
  edge: TimeEdge = "start",
): string {
  const time = turnTime(at);
  const records = sheets.flatMap((sheet) => {
    const range = sheetInterval(sheet);
    return range ? [{ sheet, ...range }] : [];
  }).sort((a, b) => b.start - a.start || a.sheet.id.localeCompare(b.sheet.id));
  const distance = (record: (typeof records)[number]) =>
    Math.min(Math.abs(time - record.start), Math.abs(time - record.end));
  const sheet = records.find((record) => edge === "end"
    ? time > record.start && time <= record.end
    : time >= record.start && time < record.end)?.sheet
    ?? records.slice().sort((a, b) => distance(a) - distance(b))[0]?.sheet;
  if (!sheet) return "+00:00";
  const evidence = [
    sheet.route.departed,
    ...sheet.lines.map((line) => line.time),
    sheet.route.arrived,
    ...sheet.crew.flatMap((member) => [member.embarkationDateTime, member.disembarkationDateTime]),
  ].filter((value) => Number.isFinite(turnTime(value)) && /(?:Z|[+-]\d{2}:\d{2})$/.test(value))
    .sort((a, b) => Math.abs(turnTime(a) - time) - Math.abs(turnTime(b) - time));
  return evidence[0]?.match(/([+-]\d{2}:\d{2})$/)?.[1] ?? "+00:00";
}

/** Project an instant to a sheet's fixed offset without using the machine timezone. */
export function turnLocalTime(at: string, offset: string): string {
  const minutes = (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(4, 6)))
    * (offset.startsWith("-") ? -1 : 1);
  return new Date(turnTime(at) + minutes * 60000).toISOString().slice(0, 19) + offset;
}

export function turnSheetTime(sheets: readonly LogSheet[], at: string, edge: TimeEdge = "start"): string {
  return turnLocalTime(at, turnSheetOffset(sheets, at, edge));
}
