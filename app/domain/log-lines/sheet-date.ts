import { normalizeIsoDate } from "../../lib/iso-date";
import { localTimezoneOffset } from "../../lib/local-timezone-offset";
import type { LogLine, LogSheet } from "../../models/logbook";

export type SheetDates = Pick<LogSheet["route"], "departed" | "arrived">;

// Legacy sheets may store "14 May 2026, 07:35" alongside time-only entries.
export function withSheetDate(line: LogLine, route?: SheetDates): LogLine {
  if (!route) return line;
  const clock = line.time.trim().match(/^(\d|[01]\d|2[0-3]):([0-5]\d(?::[0-5]\d(?:\.\d+)?)?)(Z|[+-]\d{2}:\d{2})?$/);
  if (!clock) return line;

  for (const stamp of [route.departed, route.arrived]) {
    if (!stamp) continue;
    const date = normalizeIsoDate(stamp.split(",")[0]);
    if (!date) continue;
    const local = `${date}T${clock[1].padStart(2, "0")}:${clock[2]}`;
    const zone = clock[3] ?? stamp.match(/(Z|[+-]\d{2}:\d{2})$/)?.[1] ?? localTimezoneOffset(new Date(local));
    return { ...line, time: local + zone };
  }
  return line;
}
