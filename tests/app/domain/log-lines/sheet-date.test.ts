import { describe, expect, it } from "vitest";
import { lineToForm } from "../../../../app/components/logbook/forms";
import { lineFormToLogLine } from "../../../../app/domain/log-lines/log-line-form";
import { linesAfterSave } from "../../../../app/domain/log-lines/log-line-order";
import { hasRequiredLogLineFields } from "../../../../app/domain/log-lines/required-fields";
import { withSheetDate } from "../../../../app/domain/log-lines/sheet-date";
import { calculateLogSheetMetrics } from "../../../../app/domain/logbook/sheet-metrics";
import { sampleLogSheets } from "../../../fixtures/logbook";

const { route, lines } = sampleLogSheets[0];
const legacy = { ...lines[0], time: "07:35" };

describe("time-only log entries", () => {
  it("prefills the original Preveza date and saves an edit without changing the clock or row", () => {
    expect(hasRequiredLogLineFields(legacy, route)).toBe(true);
    const form = lineToForm(withSheetDate(legacy, route));
    expect(form.time).toMatch(/^2026-05-14T07:35[+-]\d\d:\d\d$/);
    const saved = lineFormToLogLine({ ...form, remarks: "Edited" });
    expect(hasRequiredLogLineFields(saved)).toBe(true);
    expect(linesAfterSave([lines[1], legacy], saved, route)).toEqual([lines[1], saved]);
    expect(legacy.time).toBe("07:35");
  });

  it("uses arrival if necessary and prefers an explicit line offset", () => {
    const dates = { departed: "", arrived: "2026-05-14T18:10+03:00" };
    expect(withSheetDate(legacy, dates).time).toBe("2026-05-14T07:35+03:00");
    expect(withSheetDate({ ...legacy, time: "7:35:45Z" }, dates).time).toBe("2026-05-14T07:35:45Z");
    expect(withSheetDate(lines[0], dates)).toBe(lines[0]);
  });

  it("still requires a usable date, valid time and position", () => {
    expect(hasRequiredLogLineFields(legacy)).toBe(false);
    expect(hasRequiredLogLineFields(legacy, { departed: "2026-02-30", arrived: "" })).toBe(false);
    for (const fields of [{ time: "" }, { time: "24:00" }, { latitude: null }, { longitude: 181 }]) {
      expect(hasRequiredLogLineFields({ ...legacy, ...fields }, route)).toBe(false);
    }
  });

  it("measures mixed timestamps on one timeline and never subtracts clock minutes from epoch minutes", () => {
    const mixed = [legacy, { ...lines[1], time: "2026-05-14T10:00+03:00" }];
    expect(calculateLogSheetMetrics(mixed, { ...route, departed: "2026-05-14T07:35+03:00" }).motionDurationMinutes).toBe(145);
    expect(calculateLogSheetMetrics(mixed).motionDurationMinutes).toBe(0);
  });
});
