import { describe, expect, it } from "vitest";
import { sampleLogSheets } from "../fixtures/logbook";
import { turnLocalTime, turnSheetOffset, turnSheetTime } from "../../app/domain/logbook/turn-timezone";
import type { LogSheet } from "../../app/models/logbook";

function sheet(id: string, departed: string, arrived: string): LogSheet {
  return { ...structuredClone(sampleLogSheets[0]), id, lines: [], crew: [], route: { from: "", to: "", departed, arrived } };
}

describe("sheet-local turn times", () => {
  it("projects positive and negative offsets across midnight independently of machine timezone", () => {
    expect(turnLocalTime("2026-07-12T23:35:00Z", "+05:30")).toBe("2026-07-13T05:05:00+05:30");
    expect(turnLocalTime("2026-07-12T01:15:00Z", "-03:30")).toBe("2026-07-11T21:45:00-03:30");
  });

  it("uses the incoming offset for start and departing offset for end at a shared boundary", () => {
    const sheets = [
      sheet("before", "2026-07-12T18:00:00-03:00", "2026-07-12T21:00:00-03:00"),
      sheet("after", "2026-07-13T02:00:00+02:00", "2026-07-13T08:00:00+02:00"),
    ];
    const at = "2026-07-13T00:00:00Z";
    expect(turnSheetTime(sheets, at)).toBe("2026-07-13T02:00:00+02:00");
    expect(turnSheetTime(sheets, at, "end")).toBe("2026-07-12T21:00:00-03:00");
    expect(turnSheetTime([...sheets].reverse(), at, "end")).toBe("2026-07-12T21:00:00-03:00");
  });

  it("uses nearby sheet evidence in a gap and UTC when no offset is recorded", () => {
    const sheets = [sheet("one", "2026-07-12T08:00:00+02:00", "2026-07-12T18:00:00+02:00")];
    expect(turnSheetOffset(sheets, "2026-07-12T20:00:00Z")).toBe("+02:00");
    expect(turnSheetOffset([], "2026-07-12T20:00:00Z")).toBe("+00:00");
    expect(turnSheetOffset([sheet("legacy", "2026-07-12T08:00", "2026-07-12T18:00")], "2026-07-12T12:00Z")).toBe("+00:00");
  });

  it("retains fractional offset when a datetime-local edit is converted back to an instant", () => {
    const sheets = [sheet("one", "2026-07-13T00:00:00+05:45", "2026-07-13T08:00:00+05:45")];
    const offset = turnSheetOffset(sheets, "2026-07-12T20:00:00Z");
    const edited = new Date("2026-07-13T03:17:00" + offset).toISOString();
    expect(edited).toBe("2026-07-12T21:32:00.000Z");
    expect(turnSheetTime(sheets, edited).slice(0, 16)).toBe("2026-07-13T03:17");
  });
});
