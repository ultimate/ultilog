import { expect, type Page, test } from "@playwright/test";
import type { LogSheetSharePrivacy } from "../../app/models/logbook";
import { sampleBoats, sampleLogSheets } from "../fixtures/logbook";

const origin = "http://127.0.0.1:3000";
const headers = { Origin: origin };
const password = "correct horse battery staple";

async function register(page: Page, role: string) {
  const unique = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const email = `sharing-${role}-${unique}@example.test`;
  const response = await page.request.post("/api/register", { data: { name: `Sharing ${role} ${unique}`, email, password } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { id } = await response.json() as { id: string };
  return { email, id };
}

async function login(page: Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Continue to app" })).toBeVisible();
  await page.getByRole("button", { name: "Continue to app" }).click();
}

async function seed(page: Page, sheets: typeof sampleLogSheets) {
  const crewMembers = sheets.flatMap(sheet => sheet.crew).filter((crew, index, all) => all.findIndex(candidate => candidate.id === crew.id) === index).map(({ embarkationDateTime: _a, embarkationPosition: _b, disembarkationDateTime: _c, disembarkationPosition: _d, ...crew }) => crew);
  const response = await page.request.put("/api/logbook/import", {
    headers: { ...headers, "X-Ultilog-Confirm-Replace": "replace-my-entire-logbook" }, data: { boats: sampleBoats, crewMembers, sheets },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

test("returns from login to a filtered share and reviews a mixed batch of new copies and updates", async ({ browser, page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => window.localStorage.setItem("ultilog-cookie-notice-acknowledged", "true"));
  page.setDefaultTimeout(15_000);
  page.setDefaultNavigationTimeout(30_000);
  await page.context().route(/^https:\/\//, route => route.abort());
  const sourceContext = await browser.newContext();
  await sourceContext.route(/^https:\/\//, route => route.abort());
  try {
    const sourcePage = await sourceContext.newPage();
    await sourcePage.addInitScript(() => window.localStorage.setItem("ultilog-cookie-notice-acknowledged", "true"));
    sourcePage.setDefaultTimeout(15_000);
    sourcePage.setDefaultNavigationTimeout(30_000);
    const source = await register(sourcePage, "source");
    await sourcePage.goto("/login");
    await login(sourcePage, source.email);
    await expect(sourcePage.getByRole("button", { name: "Logout" })).toBeVisible();
    const shared = sampleLogSheets.slice(0, 2).map((sheet, index) => ({ ...sheet, title: `Sharing voyage ${index + 1}`, route: { ...sheet.route, departed: `2026-05-${14 + index}T08:00:00Z`, arrived: `2026-05-${14 + index}T18:00:00Z` }, share: { masterData: "public", remarks: "public", logLines: "public", technicalLog: "public", picture: "public", metrics: "public", skipper: "public", crew: "public" } as const }));
    await seed(sourcePage, shared);

    const recipient = await register(page, "recipient");
    const sharePath = `/share/${source.id}?view=list&from=2020-01-01`;
    await page.goto(sharePath);
    await page.getByRole("link", { name: "Log in", exact: true }).click();
    await expect(page).toHaveURL(/callbackUrl=/);
    await login(page, recipient.email);
    await expect(page).toHaveURL(`${origin}${sharePath}`);
    await seed(page, []);
    const destinationBoatId = sampleBoats[0].id;
    // ../../docs/full-user-journey-test-plan.md#uj-12-08-01
    // ../../docs/full-user-journey-test-plan.md#uj-12-20-01
    const firstCopy = await test.step("UJ-12-08-01 UJ-12-20-01 creates one draft from the shared sheet", async () => {
      const response = await page.request.post(`/api/shared/logbooks/${source.id}/${shared[0].id}/copy`, {
        headers,
        data: { destinationBoatId },
      });
      expect(response.ok(), await response.text()).toBe(true);
      const copy = await response.json() as { id: string };
      expect(copy.id).not.toBe(shared[0].id);
      const persisted = await page.request.get("/api/logbook");
      expect(persisted.ok()).toBe(true);
      expect((await persisted.json()).sheets).toMatchObject([{ id: copy.id, status: "Draft" }]);
      return copy;
    });
    // ../../docs/full-user-journey-test-plan.md#uj-12-20-02
    await test.step("UJ-12-20-02 rejects a second copy without confirmation", async () => {
      const repeated = await page.request.post(`/api/shared/logbooks/${source.id}/${shared[0].id}/copy`, {
        headers,
        data: { destinationBoatId },
      });
      expect(repeated.status()).toBe(409);
      expect(await repeated.json()).toMatchObject({
        code: "duplicate_shared_copy",
        previousCopy: { id: firstCopy.id },
      });
      const persisted = await page.request.get("/api/logbook");
      expect(persisted.ok()).toBe(true);
      expect((await persisted.json()).sheets).toMatchObject([{ id: firstCopy.id }]);
    });
    await page.reload();
    const cookieNotice = page.getByRole("button", { name: "Got it" });
    if (await cookieNotice.isVisible()) await cookieNotice.click();
    // ../../docs/full-user-journey-test-plan.md#uj-12-20-03
    await test.step("UJ-12-20-03 cancels an existing copy without adding a sheet", async () => {
      const select = page.getByRole("checkbox", { name: `Select ${shared[0].title}`, exact: true });
      await select.check();
      await page.getByRole("button", { name: "Copy selected (1)" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.locator(".shared-copy-badge")).toHaveText("Update existing copy");
      await expect(dialog.getByRole("combobox", { name: "Copy action" })).toHaveValue(firstCopy.id);
      await dialog.getByRole("button", { name: "Close" }).last().click();
      await expect(dialog).toBeHidden();
      const persisted = await page.request.get("/api/logbook");
      expect(persisted.ok()).toBe(true);
      expect((await persisted.json()).sheets).toMatchObject([{ id: firstCopy.id }]);
      await select.uncheck();
    });
    await page.getByRole("checkbox", { name: "Select all visible eligible sheets" }).check();
    await page.getByRole("button", { name: "Copy selected (2)" }).click();
    const dialog = page.getByRole("dialog");
    const existingRow = dialog.getByRole("group", { name: shared[0].title, exact: true });
    const newRow = dialog.getByRole("group", { name: shared[1].title, exact: true });
    await expect(existingRow.locator(".shared-copy-badge")).toHaveText("Update existing copy");
    await expect(newRow.locator(".shared-copy-badge")).toHaveText("New copy");
    await expect(dialog.getByText("Updating overwrites local voyage contents.", { exact: false })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await dialog.getByRole("button", { name: "Confirm: 1 new, 1 updates" }).click();
    await expect(dialog.getByRole("link", { name: "Open saved sheet" })).toHaveCount(2);
    const stored = await (await page.request.get("/api/logbook")).json();
    expect(stored.sheets).toHaveLength(2);
    expect(stored.sheets.some((sheet: { id: string }) => sheet.id === firstCopy.id)).toBe(true);
    await page.goto(`/share/${source.id}/${shared[0].id}`);
    await page.waitForLoadState("networkidle");
    const importButton = page.locator(".shared-copy-action > button");
    await expect(importButton).toBeEnabled();
    await expect(importButton).toHaveClass(/primary-action/);
    await importButton.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(importButton).toBeFocused();
    await expect(importButton).toHaveCSS("outline-style", "solid");
    await importButton.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const detailUrl = `/share/${source.id}/${shared[0].id}`;
    const apiUrl = `/api/shared/logbooks/${source.id}/${shared[0].id}`;
    await sourcePage.goto(`/details/${shared[0].id}`);
    const sharingDialog = sourcePage.getByRole("dialog", { name: "Share logsheet" });
    const openSharing = () => sourcePage.getByRole("button", { name: "Share log sheet", exact: true }).click();
    await openSharing();
    // ../../docs/full-user-journey-test-plan.md#uj-15-07-01
    await test.step("UJ-15-07-01 applies two selected colors in the public embed preview", async () => {
      await sharingDialog.getByLabel("Page background", { exact: true }).fill("#112233");
      await sharingDialog.getByLabel("Cards", { exact: true }).fill("#ddeeff");
      const previewLink = sharingDialog.getByRole("link", { name: "Preview embed", exact: true });
      const target = new URL((await previewLink.getAttribute("href"))!, origin);
      expect(target.searchParams.get("embed")).toBe("1");
      expect(target.searchParams.get("bg")).toBe("#112233");
      expect(target.searchParams.get("surface")).toBe("#ddeeff");
      const popup = sourcePage.waitForEvent("popup");
      await previewLink.click();
      const preview = await popup;
      try {
        await expect(preview.getByRole("heading", { name: shared[0].title })).toBeVisible();
        const theme = await preview.locator(".shared-logbook-page--embed").evaluate(element => {
          const styles = getComputedStyle(element);
          return [styles.getPropertyValue("--app-bg"), styles.getPropertyValue("--surface")];
        });
        expect(theme).toEqual(["#112233", "#ddeeff"]);
      } finally {
        await preview.close();
      }
    });
    const shareField = (name: string) => sharingDialog.getByRole("combobox", { name, exact: true });
    const changeShare = async (field: string, value: LogSheetSharePrivacy) => {
      const saved = sourcePage.waitForResponse(response =>
        new URL(response.url()).pathname === `/api/logbook/sheets/${shared[0].id}` && response.request().method() === "PUT");
      await shareField(field).selectOption(value);
      const response = await saved;
      expect(response.ok(), await response.text()).toBe(true);
    };
    // ../../docs/full-user-journey-test-plan.md#uj-14-06-01
    await test.step("UJ-14-06-01 raises skipper privacy to match crew sharing", async () => {
      await expect(shareField("Master data (from/to/boat)")).toHaveValue("public");
      await changeShare("Crew information", "private");
      await changeShare("Skipper", "private");
      await changeShare("Crew information", "registered");
      await expect(shareField("Skipper")).toHaveValue("registered");
    });
    // ../../docs/full-user-journey-test-plan.md#uj-12-08-02
    await test.step("UJ-12-08-02 prevents copying when technical log is private", async () => {
      await changeShare("Technical log", "private");
      await page.goto(detailUrl);
      await expect(page.getByRole("heading", { name: shared[0].title })).toBeVisible();
      await expect(page.getByRole("button", { name: "Copy to my logbook", exact: true })).toBeDisabled();
      const rejected = await page.request.post(`${apiUrl}/copy`, {
        headers,
        data: { destinationBoatId, allowDuplicate: true },
      });
      expect(rejected.status()).toBe(403);
      expect(await rejected.json()).toMatchObject({ code: "shared_sections_not_visible" });
      const persisted = await page.request.get("/api/logbook");
      expect(persisted.ok()).toBe(true);
      expect((await persisted.json()).sheets).toEqual(stored.sheets);
    });

    const anonymous = await browser.newContext({ baseURL: origin });
    try {
      const visitor = await anonymous.newPage();
      // ../../docs/full-user-journey-test-plan.md#uj-12-07-01
      // ../../docs/full-user-journey-test-plan.md#uj-14-06-02
      await test.step("UJ-12-07-01 UJ-14-06-02 restricts a public sheet to registered viewers", async () => {
        await expect(shareField("Loglines")).toHaveValue("public");
        await changeShare("Master data (from/to/boat)", "registered");
        await sharingDialog.getByRole("button", { name: "Close", exact: true }).click();
        await openSharing();
        await expect(shareField("Loglines")).toHaveValue("registered");
        expect((await visitor.request.get(apiUrl)).status()).toBe(404);
        expect((await page.request.get(apiUrl)).status()).toBe(200);
        await visitor.goto(detailUrl);
        await expect(visitor.getByRole("heading", { name: "Logbook not available" })).toBeVisible();
        await page.goto(detailUrl);
        await expect(page.getByRole("heading", { name: shared[0].title })).toBeVisible();
      });
      // ../../docs/full-user-journey-test-plan.md#uj-12-07-02
      await test.step("UJ-12-07-02 revokes the link for both audiences", async () => {
        await changeShare("Master data (from/to/boat)", "private");
        for (const viewer of [page, visitor]) {
          const response = await viewer.request.get(apiUrl);
          expect(response.status()).toBe(404);
          expect(await response.text()).not.toContain(shared[0].title);
          await viewer.goto(detailUrl);
          await expect(viewer.getByRole("heading", { name: "Logbook not available" })).toBeVisible();
          await expect(viewer.getByRole("heading", { name: shared[0].title })).toHaveCount(0);
        }
      });
    } finally {
      await anonymous.close();
    }
  } finally { await sourceContext.close(); }
});
