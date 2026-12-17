import { courseFields, courseSourcesFor } from "../../app/models/course-field-sources";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { LogSheetsRepository } from "../../app/lib/repositories/log-sheets-repository";
import { sampleBoats, sampleLogSheets } from "../fixtures/logbook";
import type { BoatRow, LogLineRow, LogSheetRow, PersistedLogbook } from "../../app/models/logbook";

const load = <T,>(day: number, suffix: string): T[] => JSON.parse(readFileSync(join(process.cwd(), "tests/fixtures/logbook-scanner/real-world", `2026-07-${day}_Respocean_${suffix}.json`), "utf8"));

test("shows the actual Respocean voyage mileage for a March 7, 2026 theory exam", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByRole("button", { name: "Logout" })).toBeVisible({ timeout: 30_000 });
  const sheets = Array.from({ length: 6 }, (_, index) => load<LogSheetRow>(12 + index, "log_sheet")).flat();
  const lines = Array.from({ length: 6 }, (_, index) => load<LogLineRow>(12 + index, "log_lines")).flat().map(line => ({ ...line, course_field_sources: JSON.stringify(courseSourcesFor(Object.fromEntries(courseFields.map(field => [field, line[field.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`) as keyof LogLineRow]])))) }));
  const boat = { id: sheets[0].boat_id, name: "Lazy Bone", type: "sail", registration: "", flag_state: "", home_port: "", owner: "", dimensions: "" } as BoatRow;
  const logbook = LogSheetsRepository.toLogbook([boat], sheets, [], lines);
  // Supply the captured account records through the real bootstrap response shape.
  await page.route("**/api/logbook", route => route.fulfill({ json: logbook }));
  await page.route("**/api/compliance", async route => {
    if (route.request().method() !== "GET") return route.continue();
    return route.fulfill({ json: { licenses: [{ licenseId: "ch-hochseeausweis-sail", startDate: "2026-03-07", completedManualRequirementIds: [] }] } });
  });
  await page.reload();
  await page.getByRole("button", { name: "Compliance", exact: true }).click();
  for (const id of ["ch-7-a-2-1", "ch-7-a-2-2"]) {
    const row = page.locator(".requirement-row").filter({ has: page.locator(`#requirement-copy-${id}`) });
    await expect(row.locator(".requirement-progress dl > div:first-child dd")).toHaveText("215.9");
    await expect(row.getByRole("progressbar")).toBeVisible();
  }
});

test("counts a single motor-mileage entry toward add-on days at sea", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-09T12:00:00Z"));
  await page.goto("/login");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByRole("button", { name: "Logout" })).toBeVisible({ timeout: 30_000 });
  const logbook = await (await page.request.get("/api/logbook")).json();
  const voyage = logbook.sheets[0];
  const boat = logbook.boats.find((candidate: { id: string }) => candidate.id === voyage.boatId);
  boat.type = "motor";
  voyage.title = "Test";
  voyage.route.departed = "2026-11-06T08:00:00Z";
  voyage.route.arrived = "2026-11-07T10:00:00Z";
  voyage.lines = [{ ...voyage.lines[0], time: "2026-11-07T10:00:00Z", logNm: 0, sailMiles: 0, motorMiles: 27 }];
  logbook.sheets = [voyage];
  await page.route("**/api/logbook", route => route.fulfill({ json: logbook }));
  await page.route("**/api/compliance", async route => {
    if (route.request().method() !== "GET") return route.continue();
    return route.fulfill({ json: { licenses: [{ licenseId: "ch-hochseeausweis-motor-addon", startDate: null, completedManualRequirementIds: [] }] } });
  });
  await page.reload();
  await page.getByRole("button", { name: "Compliance", exact: true }).click();
  const days = page.locator(".requirement-row").filter({ has: page.locator("#requirement-copy-ch-8-b-1") });
  await expect(days.locator(".requirement-progress dl > div:first-child dd")).toHaveText("1");
  const miles = page.locator(".requirement-row").filter({ has: page.locator("#requirement-copy-ch-8-b-2") });
  await expect(miles.locator(".requirement-progress dl > div:first-child dd")).toHaveText("27");
});

test("keeps manual license checkmarks independent of eligible vessel mileage", async ({ page }) => {
  await page.context().setExtraHTTPHeaders({ "X-Real-IP": "192.0.2.244" });
  await page.addInitScript(() => localStorage.setItem("ultilog-cookie-notice-acknowledged", "true"));
  await page.clock.setFixedTime(new Date("2026-07-10T12:00:00Z"));
  await page.goto("/login");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByRole("button", { name: "Logout" })).toBeVisible({ timeout: 30_000 });

  const headers = { Origin: "http://127.0.0.1:3000" };
  const fixture = (id: string, day: string, miles: number, motor = false) => {
    const depart = `2026-07-${day}T08:00:00+02:00`;
    const arrive = `2026-07-${day}T16:00:00+02:00`;
    return {
      ...sampleLogSheets[0], id, title: id, boatId: sampleBoats[motor ? 1 : 0].id, crew: [],
      route: { from: "Harbor", to: "Anchorage", departed: depart, arrived: arrive },
      lines: [
        { ...sampleLogSheets[0].lines[0], id: `${id}-depart`, time: depart, logNm: 0, sailMiles: 0, motorMiles: 0 },
        { ...sampleLogSheets[0].lines[1], id: `${id}-arrive`, time: arrive, logNm: miles, sailMiles: motor ? 0 : miles, motorMiles: motor ? miles : 0 },
      ],
    };
  };
  const existing = await page.request.get("/api/logbook");
  expect(existing.ok()).toBe(true);
  const { boats, crewMembers } = await existing.json() as Pick<PersistedLogbook, "boats" | "crewMembers">;
  const seeded = await page.request.put("/api/logbook/import", {
    headers: { ...headers, "X-Ultilog-Confirm-Replace": "replace-my-entire-logbook" },
    data: { boats: [...boats.filter(boat => !sampleBoats.some(sample => sample.id === boat.id)), ...sampleBoats], crewMembers, sheets: [
      fixture("before-theory", "04", 20), fixture("after-theory", "05", 30), fixture("motor-vessel", "05", 40, true),
    ] },
  });
  expect(seeded.ok(), await seeded.text()).toBe(true);

  const licenseId = "ch-hochseeausweis-sail";
  const path = "/api/compliance";
  const update = (data: object) => page.request.patch(path, { headers, data: { licenseId, ...data } });
  const read = async () => {
    const response = await page.request.get(path);
    expect(response.ok()).toBe(true);
    return response.json();
  };
  expect((await update({ action: "select-license", selected: true })).ok()).toBe(true);
  expect((await update({ action: "license-start-date", startDate: "2026-07-05" })).ok()).toBe(true);
  await page.goto("/compliance");
  const row = (id: string) => page.locator(".requirement-row").filter({ has: page.locator(`#requirement-copy-${id}`) });
  const automatic = row("ch-7-a-2-2");
  const manualId = "ch-hochseeausweis-sail-handwritten-logbook";
  const manual = row(manualId).getByRole("checkbox");
  const expectMileage = async () => {
    await expect(row("ch-7-a-2-1").locator(".requirement-progress dd").first()).toHaveText("50");
    await expect(row("ch-7-a-2-1").locator(".requirement-progress dd").nth(2)).toHaveText("950");
    await expect(automatic.locator(".requirement-progress dd").first()).toHaveText("30");
    await expect(automatic.locator(".requirement-progress dd").nth(2)).toHaveText("670");
  };

  // ../../docs/full-user-journey-test-plan.md#uj-14-07-01
  // ../../docs/full-user-journey-test-plan.md#uj-12-09-01
  await test.step("UJ-14-07-01 UJ-12-09-01 counts only eligible vessels and dates", expectMileage);
  // ../../docs/full-user-journey-test-plan.md#uj-14-07-02
  await test.step("UJ-14-07-02 rejects manual completion of automatic mileage", async () => {
    const before = await read();
    const rejected = await update({ action: "manual-requirement", requirementId: "ch-7-a-2-2", completed: true });
    expect(rejected.status()).toBe(400);
    expect(await read()).toEqual(before);
    await page.reload();
    await expectMileage();
  });
  // ../../docs/full-user-journey-test-plan.md#uj-14-07-03
  await test.step("UJ-14-07-03 persists both states of the manual checklist item", async () => {
    for (const completed of [true, false]) {
      const pending = page.waitForResponse(response =>
        new URL(response.url()).pathname === path && response.request().method() === "PATCH");
      await manual.click();
      expect((await pending).ok()).toBe(true);
      await expect(manual).toBeChecked({ checked: completed });
      await page.reload();
      await expect(manual).toBeChecked({ checked: completed });
      await expectMileage();
    }
  });
  // ../../docs/full-user-journey-test-plan.md#uj-12-09-02
  await test.step("UJ-12-09-02 removes the selected license from the tracked list", async () => {
    expect((await update({ action: "select-license", selected: false })).ok()).toBe(true);
    expect(await read()).toMatchObject({ licenses: [] });
    await page.reload();
    await expect(row(manualId)).toHaveCount(0);
  });
});
