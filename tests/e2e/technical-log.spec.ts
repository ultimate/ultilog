import { expect, type Page, test } from "@playwright/test";
import { defaultWindDriftTable } from "../../app/models/boat";
import { sampleBoats, sampleLogSheets } from "../fixtures/logbook";

const targetSheet = sampleLogSheets[0];
test("edits technical log entries and suggests previous checks", async ({ page }) => {
  // Covers technical checks, parallel line saves, reload, locking, and a second boat.
  test.setTimeout(180_000);
  await loginWithSeededDemoData(page);
  await page.goto(`/details/${targetSheet.id}`);

  await expect(page.getByRole("heading", { name: targetSheet.title })).toBeVisible();
  const previousSheet = page.getByRole("button", { name: "Previous log sheet", exact: true });
  const nextSheet = page.getByRole("button", { name: "Next log sheet", exact: true });
  await expect(previousSheet).toBeDisabled();
  await expect(previousSheet).toHaveCSS("opacity", "0.4");
  await expect(nextSheet).toBeEnabled();

  await expect(page.getByRole("heading", { name: "Checks", level: 4 })).toBeVisible();
  await expect(page.getByText("08-12: Luca / Jonas")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Technical log entry 1" })).toHaveValue("Engine oil checked");
  await expect(page.locator('datalist#technical-log-suggestions option[value="Fuel valves open"]')).toHaveCount(1);
  await expect(page.getByRole("combobox", { name: "Check status 1" })).toHaveValue("⌛");
  await page.getByRole("textbox", { name: "Main engine Beginning of sheet" }).fill("120.5");
  await page.getByRole("textbox", { name: "Main engine End of sheet" }).fill("121.5");
  await page.getByRole("textbox", { name: "Main engine End of sheet" }).blur();
  await expect(page.getByRole("row", { name: /Counter difference/ })).toContainText("01:00");
  await expect(page.getByRole("row", { name: /Runtime tracked on sheet/ })).toContainText("01:00");
  await expect.poll(async () => {
    const stored = await (await page.request.get("/api/logbook")).json();
    return stored.sheets.find((sheet: { id: string }) => sheet.id === targetSheet.id)?.engineHourCounters?.["main-engine"];
  }).toEqual({ start: 120.5, end: 121.5 });
  await expect(page.getByText("Unable to save the latest changes. Please try again.")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Main engine Beginning of sheet" })).toHaveValue("120:30");
  await expect(page.getByRole("textbox", { name: "Main engine End of sheet" })).toHaveValue("121:30");
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator(".engine-hour-counter-section .table-scroll").scrollIntoViewIfNeeded();
  await expect(page.locator(".engine-hour-counter-section .table-scroll")).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("combobox", { name: "Check status 1" }).selectOption("✅");
  await expect(page.getByRole("combobox", { name: "Check status 1" })).toHaveValue("✅");

  await page.getByRole("combobox", { name: "New technical log entry" }).fill("✅ Generator belt inspected");
  await page.getByRole("button", { name: "Add technical log entry" }).click();
  await expect(page.getByRole("combobox", { name: "Technical log entry 6" })).toHaveValue("✅ Generator belt inspected");

  await page.getByRole("combobox", { name: "Technical log entry 6" }).fill("⚠️ Generator belt recheck tomorrow");
  await page.getByRole("button", { name: "Save Technical log entry 6" }).click();
  await expect(page.getByRole("combobox", { name: "Technical log entry 6" })).toHaveValue("⚠️ Generator belt recheck tomorrow");

  await page.getByRole("button", { name: "Delete technical log entry 6" }).click();
  await expect(page.getByRole("combobox", { name: "Technical log entry 6" })).toHaveCount(0);

  await test.step("saves new lines rapidly without duplicate rows or ordering failures", async () => {
    const rows = page.locator(".log-lines-table tbody tr");
    const initialCount = await rows.count();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const firstStarted = new Promise<void>(resolve => { started = resolve; });
    let first = true;
    const failures: number[] = [];
    page.on("response", response => {
      if (response.url().includes(`/sheets/${targetSheet.id}/lines`) && !response.ok()) failures.push(response.status());
    });
    await page.route(`**/sheets/${targetSheet.id}/lines`, async route => {
      if (first && route.request().method() === "POST") { first = false; started(); await held; }
      await route.continue();
    });
    try {
      for (const [index, time] of ["2026-10-12T11:10", "2026-10-12T11:20"].entries()) {
        await page.getByRole("button", { name: "+ Add line", exact: true }).click();
        const editor = page.locator(".inline-line-row").last();
        const picker = editor.locator('input[type="datetime-local"]');
        await picker.fill(time);
        const pickerBounds = await picker.boundingBox();
        const buttonBounds = await editor.locator(".formatted-date-calendar").boundingBox();
        expect(pickerBounds).not.toBeNull();
        expect(buttonBounds).not.toBeNull();
        expect(pickerBounds!.x).toBeGreaterThanOrEqual(buttonBounds!.x);
        expect(pickerBounds!.x + pickerBounds!.width).toBeLessThanOrEqual(buttonBounds!.x + buttonBounds!.width);
        for (const [label, value] of [["Lat", "38.5"], ["Lon", "20.5"]]) {
          const coordinate = editor.getByRole("textbox", { name: label, exact: true });
          await coordinate.click();
          await expect(coordinate).toBeFocused();
          await coordinate.fill(value);
        }
        await editor.getByRole("button", { name: "Save line", exact: true }).click();
        if (index === 0) await firstStarted;
        await expect(rows).toHaveCount(initialCount + index + 1);
      }
    } finally { release(); }
    await expect(page.locator(".inline-line-row")).toHaveCount(0);
    await expect(rows).toHaveCount(initialCount + 2);
    await expect.poll(async () => {
      const stored = await (await page.request.get("/api/logbook")).json();
      return stored.sheets.find((sheet: { id: string }) => sheet.id === targetSheet.id)?.lines.length;
    }).toBe(initialCount + 2);
    expect(failures).toEqual([]);
    await expect(page.getByText("Unable to save the latest changes. Please try again.", { exact: false })).toHaveCount(0);
    await page.reload();
    await expect(rows).toHaveCount(initialCount + 2);
  });

  await page.getByRole("button", { name: "Lock log sheet" }).click();
  await expect(page.getByRole("combobox", { name: "Technical log entry 1" })).toBeDisabled();
  await expect(page.getByRole("combobox", { name: "New technical log entry" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Delete technical log entry 1" })).toBeDisabled();

  const motorSheet = sampleLogSheets[1];
  await page.goto(`/details/${motorSheet.id}`);
  const firstLine = page.locator(".log-lines-table tbody tr").first();
  await firstLine.getByRole("button", { name: "✏️" }).click();
  await page.getByRole("textbox", { name: "Port engine Engine runtime increment" }).fill("0.5");
  await page.getByRole("textbox", { name: "Starboard engine Engine runtime increment" }).fill("0.6");
  await firstLine.getByRole("button", { name: "💾" }).click();
  await expect.poll(async () => {
    const stored = await (await page.request.get("/api/logbook")).json();
    return stored.sheets.find((sheet: { id: string }) => sheet.id === motorSheet.id)?.lines[0]?.engineHours;
  }).toEqual({ "port-engine": 0.5, "starboard-engine": 0.6 });
  await expect(page.getByText("Unable to save the latest changes. Please try again.")).toHaveCount(0);
  const storedSheets = (await (await page.request.get("/api/logbook")).json()).sheets as { id: string }[];
  await page.goto(`/details/${storedSheets.at(-1)!.id}`);
  await expect(nextSheet).toBeDisabled();
  await expect(nextSheet).toHaveCSS("opacity", "0.4");
  await expect(previousSheet).toBeEnabled();
});

test("preserves formatted date/time drafts and localized numeric input", async ({ page }) => {
  await loginWithSeededDemoData(page);
  await page.goto(`/details/${targetSheet.id}`);
  const row = page.locator(".log-lines-table tbody tr").first();
  await row.getByRole("button", { name: "✏️" }).click();
  const time = row.getByRole("textbox", { name: "Log line date and time", exact: true });
  await page.setViewportSize({ width: 2560, height: 1440 });
  const showCourses = page.getByRole("button", { name: "Show course conversion columns", exact: true });
  if (await showCourses.count()) await showCourses.click();
  await expect.poll(() => page.locator(".log-lines-table").evaluate(table => table.parentElement!.scrollWidth - table.parentElement!.clientWidth)).toBeLessThanOrEqual(1);
  await time.fill("12/10/2026, 10:");
  await time.pressSequentially("45", { delay: 150 });
  await expect(time).toHaveValue("12/10/2026, 10:45");
  const weather = row.locator("td").nth(4).locator("option");
  await expect(weather).toHaveText(["—", "☀️", "🌤️", "⛅", "🌥️", "☁️", "🌫️", "🌦️", "🌧️", "⛈️", "🌩️", "🌨️", "❄️", "🌪️", "⭐"]);
  await expect(row.locator('input[data-line-field="temperature"]')).toHaveAttribute("step", "1");
  await expect(page.locator(".course-tooltip-trigger")).toHaveCount(1);
  await page.locator(".course-tooltip-trigger").focus();
  await page.locator(".course-tooltip-trigger").press("Enter");
  await expect(page.getByRole("tooltip")).toContainText("Compass course");
  await expect(page.getByRole("tooltip")).toContainText("Course over ground");
  const checkTooltipAnchor = async () => {
    const icon = await page.locator(".course-tooltip-icon").boundingBox();
    const tooltip = await page.getByRole("tooltip").boundingBox();
    expect(icon).not.toBeNull();
    expect(tooltip).not.toBeNull();
    expect(Math.abs(tooltip!.y - (icon!.y + icon!.height + 8))).toBeLessThan(2);
    expect(Math.abs(tooltip!.x + tooltip!.width / 2 - (icon!.x + icon!.width / 2))).toBeLessThan(2);
  };
  await checkTooltipAnchor();
  // A delayed focus scroll must reposition the tooltip, not dismiss it.
  await page.evaluate(() => window.dispatchEvent(new Event("scroll")));
  await expect(page.getByRole("tooltip")).toBeVisible();
  await checkTooltipAnchor();
  await page.locator(".course-tooltip-trigger").press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await row.getByRole("button", { name: "💾" }).click();
  await expect.poll(async () => {
    const stored = await (await page.request.get("/api/logbook")).json();
    return stored.sheets.find((sheet: { id: string }) => sheet.id === targetSheet.id)?.lines.find((line: { id: string }) => line.id === targetSheet.lines[0].id)?.time;
  }).toContain("2026-10-12T10:45");
  await page.reload();
  const savedRow = page.locator(".log-lines-table tbody tr").filter({ hasText: targetSheet.lines[0].weatherRemark });
  await expect.poll(() => page.locator(".log-lines-table").evaluate(table => table.parentElement!.scrollWidth - table.parentElement!.clientWidth)).toBeLessThanOrEqual(1);
  await savedRow.getByRole("button", { name: "✏️" }).click();
  await expect(page.locator(".inline-line-row").getByRole("textbox", { name: "Log line date and time", exact: true })).toHaveValue("12/10/2026, 10:45");
  await page.locator(".inline-line-row").getByRole("button", { name: "Cancel", exact: true }).click();
  await test.step("matches numeric separators between view and editor", async () => {
    await page.getByLabel("Language", { exact: true }).first().selectOption("de");
    const lineId = targetSheet.lines[1].id;
    const row = page.locator(".log-lines-table tbody tr").filter({ hasText: targetSheet.lines[1].weatherRemark });
    await expect(row).toContainText("7,2");
    await row.getByRole("button", { name: "✏️" }).click();
    const editor = page.locator(".inline-line-row");
    const speed = editor.locator('input[data-line-field="speedKn"]');
    await expect(speed).toHaveValue("7,2");
    await speed.focus();
    await expect(speed).toHaveValue("7,2");
    await speed.fill("7.25");
    await expect(speed).toHaveValue("7.25");
    await speed.blur();
    await expect(speed).toHaveValue("7,25");
    await speed.fill("7,75");
    await speed.blur();
    await expect(speed).toHaveValue("7,75");
    await editor.getByRole("button", { name: "💾" }).click();
    await expect.poll(async () => {
      const stored = await (await page.request.get("/api/logbook")).json();
      return stored.sheets.find((sheet: { id: string }) => sheet.id === targetSheet.id)?.lines.find((line: { id: string }) => line.id === lineId)?.speedKn;
    }).toBe(7.75);
    await row.getByRole("button", { name: "✏️" }).click();
    await expect(editor.locator('input[data-line-field="speedKn"]')).toHaveValue("7,75");
  });
});

test("chooses sheet, log-line and crew datetimes while preserving format and timezone", async ({ page }) => {
  await loginWithSeededDemoData(page, "+03:00");
  await page.goto(`/details/${targetSheet.id}`);
  const storedSheet = async () => (await (await page.request.get("/api/logbook")).json()).sheets.find((sheet: { id: string }) => sheet.id === targetSheet.id);

  for (const [boundary, rowIndex, value, offset] of [["departed", 1, "2026-10-12T08:30", "+02:00"], ["arrived", 2, "2026-10-12T18:45", "+04:00"]] as const) {
    await page.locator(".header-table-row").nth(rowIndex).locator(".inline-value-button").first().click();
    const editor = page.locator(`.inline-value-editor-${boundary}`);
    const picker = editor.locator('input[type="datetime-local"]');
    await picker.click();
    await page.keyboard.press("Escape");
    await picker.fill(`${value.slice(0, -2)}00`);
    await editor.locator('input[type="text"]').fill("invalid");
    await picker.fill(value);
    await expect(editor.locator('input[type="text"]')).toHaveValue(`12/10/2026, ${value.slice(11)}`);
    await editor.getByRole("combobox").selectOption(offset);
    await editor.getByRole("button", { name: "Approve change" }).click();
    await expect.poll(async () => (await storedSheet()).route[boundary]).toBe(`${value}:00${offset}`);
  }

  // Leave a gap in stored row positions before changing a date across days.
  const deletion = page.waitForResponse(response => response.request().method() === "DELETE" && response.url().endsWith(`/lines/${targetSheet.lines[0].id}`));
  await page.locator(".log-lines-table tbody tr").first().getByRole("button", { name: "🗑️" }).click();
  expect((await deletion).ok()).toBeTruthy();
  const row = page.locator(".log-lines-table tbody tr").first();
  await row.getByRole("button", { name: "✏️" }).click();
  await row.getByLabel("Line time zone", { exact: true }).selectOption("+05:45");
  await row.locator('input[type="datetime-local"]').fill("2026-10-13T10:20");
  await expect(row.getByRole("textbox", { name: "Log line date and time", exact: true })).toHaveValue("13/10/2026, 10:20");
  const reordered = page.waitForResponse(response => response.url().endsWith(`/sheets/${targetSheet.id}/lines/reorder`));
  await row.getByRole("button", { name: "💾" }).click();
  const orderResponse = await reordered;
  expect(orderResponse.ok(), await orderResponse.text()).toBeTruthy();
  await expect(page.locator(".inline-line-row")).toHaveCount(0);
  await expect.poll(async () => (await storedSheet()).lines.find((line: { id: string }) => line.id === targetSheet.lines[1].id)?.time).toBe("2026-10-13T10:20:00+05:45");

  for (const [label, field, value] of [["From", "embarkationDateTime", "2026-10-12T08:35"], ["To", "disembarkationDateTime", "2026-10-12T18:40"]] as const) {
    await page.getByLabel(`Choose date and time: Crew 1 ${label} datetime`, { exact: true }).fill(value);
    await expect(page.getByRole("textbox", { name: `Crew 1 ${label} datetime`, exact: true })).toHaveValue(`12/10/2026, ${value.slice(11)}`);
    await expect.poll(async () => (await storedSheet()).crew[0][field]).toBe(`${value}:00+03:00`);
  }
  await page.reload();
  expect((await storedSheet()).lines.at(-1)?.time).toBe("2026-10-13T10:20:00+05:45");
  await expect(page.getByRole("textbox", { name: "Crew 1 From datetime", exact: true })).toHaveValue("12/10/2026, 08:35");
  await page.getByRole("button", { name: "Lock log sheet" }).click();
  await expect(page.getByLabel("Choose date and time: Crew 1 From datetime", { exact: true })).toBeDisabled();
  await expect(page.getByLabel("Choose date and time: Crew 1 To datetime", { exact: true })).toBeDisabled();
});

// ../../docs/full-user-journey-test-plan.md#uj-05-02
test("UJ-05-02 persists boat engine arrow ordering and multiline dimensions after reload", async ({ page }) => {
  await loginWithSeededDemoData(page);
  const boatId = sampleBoats[0].id;
  await page.goto(`/boats/${boatId}`);
  const form = page.locator("form.inline-edit-grid");
  const rows = form.locator(".engine-manager-row");
  await expect(rows).toHaveCount(1);
  const firstName = await rows.first().getByRole("textbox", { name: "Engine name", exact: true }).inputValue();
  await form.getByRole("button", { name: "Add engine", exact: true }).click();
  await rows.nth(1).getByRole("textbox", { name: "Engine name", exact: true }).fill("Second engine");
  const save = async () => {
    const response = page.waitForResponse(response => response.url().endsWith(`/boats/${boatId}`) && response.request().method() === "PUT");
    await form.getByRole("button", { name: "Save boat", exact: true }).click();
    const saved = await response;
    expect(saved.ok(), await saved.text()).toBeTruthy();
    // The boat detail route restores the editor after saving. Reload to verify
    // persisted values instead of depending on a transient form closing.
    await page.reload();
    await expect(rows).toHaveCount(2);
  };
  await save();
  const before = await (await page.request.get("/api/logbook")).json();
  const ids = before.boats.find((boat: { id: string }) => boat.id === boatId).engines.map((engine: { id: string }) => engine.id);
  // ../../docs/full-user-journey-test-plan.md#uj-05-02-01
  await rows.nth(1).getByRole("button", { name: "↑", exact: true }).click();
  const dimensions = "Length: 10m\nBeam: 3m\nDraft: 1.5m";
  await form.getByRole("textbox", { name: "Dimensions & data", exact: true }).fill(dimensions);
  await form.getByRole("textbox", { name: "Manufacturer & model", exact: true }).fill("Yard Model 10");
  await save();
  // ../../docs/full-user-journey-test-plan.md#uj-05-02-02
  await page.reload();
  await expect(form.getByRole("textbox", { name: "Dimensions & data", exact: true })).toHaveValue(dimensions);
  await expect(form.getByRole("textbox", { name: "Manufacturer & model", exact: true })).toHaveValue("Yard Model 10");
  await expect(rows.nth(0).getByRole("textbox", { name: "Engine name", exact: true })).toHaveValue("Second engine");
  await expect(rows.nth(1).getByRole("textbox", { name: "Engine name", exact: true })).toHaveValue(firstName);
  const after = await (await page.request.get("/api/logbook")).json();
  expect(after.boats.find((boat: { id: string }) => boat.id === boatId).engines.map((engine: { id: string }) => engine.id)).toEqual([...ids].reverse());
});

// ../../docs/full-user-journey-test-plan.md#uj-12-13
test("UJ-12-13 requires an engine label before creating a boat", async ({ page }) => {
  await page.context().setExtraHTTPHeaders({ "X-Real-IP": "192.0.2.245" });
  await loginWithSeededDemoData(page);
  const readBoats = async () => {
    const response = await page.request.get("/api/logbook");
    expect(response.ok()).toBe(true);
    return (await response.json()).boats;
  };
  const before = await readBoats();
  await page.goto("/boats/new");
  const form = page.locator("form.inline-edit-grid");
  const name = form.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Validation sailboat");
  await form.getByRole("button", { name: "Add engine", exact: true }).click();
  const engine = form.locator(".engine-manager-row").last();
  const engineName = engine.getByRole("textbox", { name: "Engine name", exact: true });
  const label = engine.getByRole("textbox", { name: "Short label", exact: true });
  await engineName.fill("Auxiliary engine");
  const submit = form.getByRole("button", { name: "Create boat", exact: true });
  // ../../docs/full-user-journey-test-plan.md#uj-12-13-01
  await label.clear();
  await submit.click();
  expect(await label.evaluate((field: HTMLInputElement) => field.validity.valueMissing)).toBe(true);
  await expect(name).toHaveValue("Validation sailboat");
  await expect(engineName).toHaveValue("Auxiliary engine");
  expect(await readBoats()).toEqual(before);

  // ../../docs/full-user-journey-test-plan.md#uj-12-13-02
  await label.fill("Aux");
  const saved = page.waitForResponse(response =>
    new URL(response.url()).pathname === "/api/logbook/boats" && response.request().method() === "POST");
  await submit.click();
  const response = await saved;
  expect(response.ok(), await response.text()).toBe(true);
  await expect(page).not.toHaveURL(/\/boats\/new$/);
  await page.reload();
  const after = await readBoats();
  expect(after).toHaveLength(before.length + 1);
  expect(after.filter((boat: { name: string }) => boat.name === "Validation sailboat")).toMatchObject([
    { engines: expect.arrayContaining([expect.objectContaining({ name: "Auxiliary engine", label: "Aux" })]) },
  ]);
});

async function loginWithSeededDemoData(page: Page, crewTimezone?: string) {
  await page.goto("/login");
  const demoLogin = page.getByRole("button", { name: "Try the demo" });
  await expect(demoLogin).toBeVisible();
  await expect(demoLogin).toBeEnabled();
  const loginResponse = page.waitForResponse(response => response.url().endsWith("/api/demo-login") && response.request().method() === "POST");
  await demoLogin.click();
  const response = await loginResponse;
  expect(response.ok(), `Demo login failed (${response.status()}): ${await response.text()}`).toBeTruthy();
  await expect(page.getByRole("button", { name: "Logout" })).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  await removeDemoLogsheets(page);
  const seedResponse = await page.request.put("/api/logbook/import", { headers: { Origin: "http://127.0.0.1:3000", "X-Ultilog-Confirm-Replace": "replace-my-entire-logbook" },
    data: { boats: sampleBoats.map(boat => ({ ...boat, windDriftTable: defaultWindDriftTable() })), crewMembers: crewProfilesFromSheets(sampleLogSheets), sheets: sampleLogSheets.map(sheet => ({ ...sheet, crew: sheet.crew.map(member => ({ ...member, embarkationDateTime: `${member.embarkationDateTime}${crewTimezone ?? ""}`, disembarkationDateTime: `${member.disembarkationDateTime}${crewTimezone ?? ""}` })), lines: sheet.lines.map(line => ({ ...line, time: `${line.time}+00:00` })) })) },
  });
  expect(seedResponse.ok(), await seedResponse.text()).toBeTruthy();
  await page.reload();
  await expect(page.getByRole("button", { name: "Logout" })).toBeVisible({ timeout: 30_000 });
}

async function removeDemoLogsheets(page: Page) {
  const currentResponse = await page.request.get("/api/logbook");
  expect(currentResponse.ok()).toBeTruthy();
  const currentLogbook = await currentResponse.json();
  // Clear the sheets atomically before replacing demo boat IDs. Individual
  // deletes can race the client's queued normalization saves after login.
  const clearResponse = await page.request.put("/api/logbook/import", { headers: { Origin: "http://127.0.0.1:3000", "X-Ultilog-Confirm-Replace": "replace-my-entire-logbook" }, data: { ...currentLogbook, sheets: [] } });
  expect(clearResponse.ok(), await clearResponse.text()).toBeTruthy();
  await expect.poll(async () => (await (await page.request.get("/api/logbook")).json()).sheets.length).toBe(0);
}

function crewProfilesFromSheets(sheets: typeof sampleLogSheets) {
  return sheets.flatMap((sheet) => sheet.crew).filter((crew, index, crews) => crews.findIndex((candidate) => candidate.id === crew.id) === index).map(({ embarkationDateTime, embarkationPosition, disembarkationDateTime, disembarkationPosition, ...crew }) => crew);
}
