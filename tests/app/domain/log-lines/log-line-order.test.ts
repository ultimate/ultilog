import { describe, expect, it } from "vitest";
import { linesAfterSave, sortLogLinesByTime } from "../../../../app/domain/log-lines/log-line-order";
import type { LogLine } from "../../../../app/models/logbook";

describe("linesAfterSave", () => {
  const late = line("late", "2026-08-17T16:00:00Z");
  const early = line("early", "2026-08-17T08:00:00Z");

  it("keeps an edited row in place when its timestamp is equivalent", () => {
    const edited = { ...early, time: "2026-08-17T10:00:00+02:00", remarks: "Updated" };
    expect(linesAfterSave([late, early], edited)).toEqual([late, edited]);
  });

  it("orders new and retimed rows chronologically", () => {
    const middle = line("middle", "2026-08-17T12:00:00Z");
    expect(linesAfterSave([early, late], middle)).toEqual([early, middle, late]);
    const moved = line("late", "2026-08-17T06:00:00Z");
    expect(linesAfterSave([early, late], moved)).toEqual([moved, early]);
  });
});

describe("sortLogLinesByTime", () => {
  it("places a newly saved line into chronological order", () => {
    const lines = [line("late", "2026-08-17T16:00:00Z"), line("early", "2026-08-17T08:00:00Z"), line("middle", "2026-08-17T12:00:00Z")];

    expect(sortLogLinesByTime(lines).map(({ id }) => id)).toEqual(["early", "middle", "late"]);
    expect(lines.map(({ id }) => id)).toEqual(["late", "early", "middle"]);
  });

  it("supports time-only values and keeps invalid values at the bottom", () => {
    const lines = [line("unknown", ""), line("afternoon", "14:30"), line("morning", "08:15")];

    expect(sortLogLinesByTime(lines).map(({ id }) => id)).toEqual(["morning", "afternoon", "unknown"]);
  });
});

function line(id: string, time: string) {
  return { id, time } as LogLine;
}
