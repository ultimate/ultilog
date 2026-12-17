import { expect, type Page, test } from "@playwright/test";
import { sampleBoats, sampleLogSheets } from "../fixtures/logbook";

test.use({ hasTouch: true });

test("imports a scanned logbook image and opens the created draft sheet", async ({ page }) => {
  const createdSheetId = "11111111-2222-4333-8444-555555555555";
  let uploadAttempts = 0;
  let finishScan!: () => void;
  const scanProgress = new Promise<void>(resolve => { finishScan = resolve; });

  await loginWithSeededRegisteredData(page);
  await openModule(page, "Logsheet list", "+ New sheet");
  // Reproduce a stale manual-create state before starting the background scan.
  await page.getByRole("button", { name: "+ New sheet" }).click();
  await expect(page.getByRole("button", { name: "Save" })).toBeVisible();
  await openModule(page, "Logsheet list", "+ New sheet");

  const currentLogbookResponse = await page.request.get("/api/logbook");
  expect(currentLogbookResponse.ok()).toBeTruthy();
  const currentLogbook = await currentLogbookResponse.json();
  // ../../docs/full-user-journey-test-plan.md#uj-12-05-01
  await test.step("UJ-12-05-01 rejects non-image scanner uploads without creating a draft", async () => {
    const rejected = await page.request.post("/api/logbook/scanner", {
      headers: { Origin: "http://127.0.0.1:3000" },
      multipart: {
        boatId: currentLogbook.boats[0].id,
        files: { name: "not-an-image.txt", mimeType: "text/plain", buffer: Buffer.from("not an image") },
      },
    });
    expect(rejected.status()).toBe(415);
    expect(await rejected.json()).toMatchObject({ code: "unsupported_file_type" });
    const persisted = await page.request.get("/api/logbook");
    expect(persisted.ok()).toBe(true);
    expect((await persisted.json()).sheets).toEqual(currentLogbook.sheets);
  });
  let scannedSheet = {
    id: createdSheetId,
    title: "Scanned marina departure",
    dateText: "04 Jul 2026",
    status: "Draft",
    source: "scanner",
    verificationNote: "Please verify scanned information before locking this sheet.",
    scannerWarnings: [
      { id: "warning-sheet", code: "missingSheetTitle" },
      { id: "warning-latitude", code: "missingFields", row: 1, fields: ["latitude"] },
      { id: "warning-longitude", code: "missingFields", row: 1, fields: ["longitude"] },
    ],
    boatId: currentLogbook.boats[0].id,
    route: {
      from: "Sample Harbor",
      to: "Test Anchorage",
      departed: "04 Jul 2026, 09:00",
      arrived: "04 Jul 2026, 11:30",
    },
    crew: [],
    technicalChecks: [],
    lines: sampleLogSheets[0].lines.slice(0, 1).map(line => ({ ...line, time: `${line.time}+00:00` })),
  };

  await page.route("**/api/logbook/scanner", async (route) => {
    uploadAttempts++;
    expect(route.request().method()).toBe("POST");
    if (uploadAttempts === 1) {
      await route.fulfill({ status: 503, json: { error: "Scanner fixture temporarily unavailable." } });
      return;
    }
    await scanProgress;
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ sheetId: createdSheetId }),
    });
  });

  await page.route("**/api/logbook", async (route) => {
    if (route.request().method() === "GET" && uploadAttempts === 2) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...currentLogbook,
          sheets: [...currentLogbook.sheets, scannedSheet],
        }),
      });
      return;
    }
    await route.continue();
  });
  await page.route(`**/api/logbook/sheets/${createdSheetId}`, async (route) => {
    expect(route.request().method()).toBe("PUT");
    const submittedSheet = route.request().postDataJSON();
    const persistedSheet = {
      ...submittedSheet,
      revision: (submittedSheet.revision ?? 0) + 1,
      createdAt: submittedSheet.createdAt ?? "2026-07-04T09:00:00.000Z",
      updatedAt: "2026-07-04T12:00:00.000Z",
    };
    // Focused sheet updates deliberately omit lines. Merge the returned metadata
    // into the full GET fixture instead of replacing it with the focused payload.
    scannedSheet = { ...scannedSheet, ...persistedSheet, lines: scannedSheet.lines };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(persistedSheet) });
  });

  const chooseImage = async () => {
    await page.getByRole("button", { name: "Scan / Import" }).click();
    await expect(page.getByRole("button", { name: "Scan with camera" })).toBeVisible();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Import photos" }).click();
    await (await chooser).setFiles({
      name: "sample-logbook-scan.png",
      mimeType: "image/png",
      buffer: Buffer.from(samplePngBase64, "base64"),
    });
  };

  const upload = async () => {
    await expect(page.getByRole("dialog", { name: "Configure scan" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue and upload" })).toBeDisabled();
    await page.getByRole("checkbox", { name: "I have read and agree to the privacy notice." }).check();
    await page.getByRole("button", { name: "Continue and upload" }).click();
  };

  // ../../docs/full-user-journey-test-plan.md#uj-12-05-03
  await test.step("UJ-12-05-03 reports a scan failure and opens the draft after retry", async () => {
    await chooseImage();
    await upload();
    await expect(page.getByText("Scanner fixture temporarily unavailable.", { exact: true })).toBeVisible();
    await expect(page).not.toHaveURL(new RegExp(`/details/${createdSheetId}$`));
    const retry = page.getByRole("button", { name: "Continue and upload" });
    await expect(retry).toBeEnabled();
    await retry.click();
    try {
      await expect(page.locator(".scanner-upload-status")).toContainText("Scanning logbook photo");
      await expect(page.getByRole("progressbar", { name: "Scanning logbook photo…" })).toBeVisible();
    } finally {
      finishScan();
    }
    await expect(page).toHaveURL(new RegExp(`/details/${createdSheetId}$`));
    expect(uploadAttempts).toBe(2);
  });
  await expect(page.getByRole("heading", { name: scannedSheet.title })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save" })).not.toBeVisible();
  await expect(page.getByLabel("Scanned draft verification notice")).toBeVisible();
  await expect(page.getByLabel("Scanned draft verification notice")).toContainText("Please verify scanned information before locking this sheet.");
  const highlightedLatitude = page.locator("#scanner-warning-row-1-latitude.scanner-warning-field");
  await expect(highlightedLatitude).toHaveAttribute("title", "Row 1 is missing or unclear: Lat.");
  await page.getByLabel("Language").first().selectOption("fr");
  await expect(highlightedLatitude).toHaveAttribute("title", "Ligne 1 manquante ou peu claire : Lat.");
  // The locale switch also translates the select's accessible name, so query it
  // again with its current label instead of reusing an English-label locator.
  await page.getByLabel("Langue").first().selectOption("en");
  await page.setViewportSize({ width: 390, height: 844 });
  await test.step("navigates and acknowledges scanner warnings sequentially", async () => {
    await expect(page.getByText("Warning 0 of 3", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Next warning" }).click();
    const sheetWarning = page.getByLabel("Active warning: Missing or unclear sheet title.");
    await expect(sheetWarning).toBeFocused();
    await expect(page.getByText("Warning 1 of 3", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Next warning" }).click();
    await expect(highlightedLatitude).toBeFocused();
    await expect(page.getByRole("dialog", { name: "Row 1 is missing or unclear: Lat." })).toBeVisible();
    await expect(page.getByText("Warning 2 of 3", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Previous warning" }).click();
    await expect(sheetWarning).toBeFocused();
    await page.getByRole("button", { name: "Next warning" }).click();
    await expect(highlightedLatitude).toBeFocused();
    await page.keyboard.press("Escape");
    await highlightedLatitude.focus();
    await page.keyboard.press("Enter");
    const warningDialog = page.getByRole("dialog", { name: "Row 1 is missing or unclear: Lat." });
    const acknowledgeButton = warningDialog.getByRole("button", { name: "Acknowledge" });
    await expect(acknowledgeButton).toBeFocused();
    await page.keyboard.press("Enter");
    const highlightedLongitude = page.locator("td.scanner-warning-field").filter({ hasText: String(scannedSheet.lines[0].longitude) });
    await expect(highlightedLongitude).toBeFocused();
    await expect(page.getByRole("dialog", { name: "Row 1 is missing or unclear: Lon." })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog").getByRole("button", { name: "Acknowledge" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(sheetWarning).toBeFocused();
    await sheetWarning.getByRole("button", { name: "Acknowledge" }).click();
    await expect(page.getByLabel("Scanned draft verification notice")).toContainText("0 active of 3 total warnings");
    await expect(page.getByText("Warning 0 of 0", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Previous warning" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Next warning" })).toBeDisabled();
    await expect(highlightedLatitude).toHaveCount(0);

    await page.getByLabel("Show acknowledged warnings").check();
    const acknowledgedWarningCell = page.locator("#scanner-warning-row-1-latitude.scanner-warning-field.acknowledged");
    await acknowledgedWarningCell.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog").getByRole("button", { name: "Restore warning" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(acknowledgedWarningCell).toBeFocused();
  });

  await page.reload();
  await expect(page.getByLabel("Scanned draft verification notice")).toContainText("0 active of 3 total warnings");
  await expect(page.locator("#scanner-warning-row-1-latitude.scanner-warning-field")).toHaveCount(0);

  await page.getByLabel("Show acknowledged warnings").check();
  const acknowledgedLatitude = page.locator("#scanner-warning-row-1-latitude.scanner-warning-field.acknowledged");
  await acknowledgedLatitude.tap();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Restore warning" })).toBeVisible();

  // Warning review is metadata and remains available after the sheet is locked.
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Lock log sheet", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unlock log sheet", exact: true })).toBeVisible();
  await acknowledgedLatitude.tap();
  await page.getByRole("dialog").getByRole("button", { name: "Restore warning" }).click();
  await expect(page.getByLabel("Scanned draft verification notice")).toContainText("1 active of 3 total warnings");
  await expect(page.locator("#scanner-warning-row-1-latitude.scanner-warning-field")).toBeVisible();
  await expect(page.locator(".log-lines-table tbody tr")).toHaveCount(scannedSheet.lines.length);
  const activeLatitude = page.locator("#scanner-warning-row-1-latitude.scanner-warning-field:not(.acknowledged)");
  // ../../docs/full-user-journey-test-plan.md#uj-15-05-01
  await test.step("UJ-15-05-01 acknowledges the last active warning by touch", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await activeLatitude.tap();
    await page.getByRole("dialog").getByRole("button", { name: "Acknowledge", exact: true }).click();
    await expect(page.getByLabel("Scanned draft verification notice")).toContainText("0 active of 3 total warnings");
    await expect(activeLatitude).toHaveCount(0);
  });

  // ../../docs/full-user-journey-test-plan.md#uj-15-05-02
  await test.step("UJ-15-05-02 restores the touch-acknowledged warning without changing rows", async () => {
    await page.getByLabel("Show acknowledged warnings").check();
    await acknowledgedLatitude.tap();
    await page.getByRole("dialog").getByRole("button", { name: "Restore warning" }).click();
    await expect(page.getByLabel("Scanned draft verification notice")).toContainText("1 active of 3 total warnings");
    await expect(activeLatitude).toBeVisible();
    await expect(page.locator(".log-lines-table tbody tr")).toHaveCount(scannedSheet.lines.length);
    expect(scannedSheet.lines).toEqual(sampleLogSheets[0].lines.slice(0, 1).map(line => ({ ...line, time: `${line.time}+00:00` })));
  });
  expect(uploadAttempts).toBe(2);
});

async function loginWithSeededRegisteredData(page: Page) {
  const unique = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const email = `scanner-${unique}@example.test`;
  const password = "correct horse battery staple";

  const registerResponse = await page.request.post("/api/register", {
    data: { name: `Scanner Tester ${unique}`, email, password },
  });
  expect(registerResponse.ok()).toBeTruthy();

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expectLoggedIn(page);
  const seedResponse = await page.request.put("/api/logbook/import", { headers: { Origin: "http://127.0.0.1:3000", "X-Ultilog-Confirm-Replace": "replace-my-entire-logbook" },
    data: { boats: sampleBoats, crewMembers: crewProfilesFromSheets(sampleLogSheets), sheets: sampleLogSheets },
  });
  expect(seedResponse.ok()).toBeTruthy();
  await page.reload();
  await expectLoggedIn(page);
}

async function expectLoggedIn(page: Page) {
  await expect(async () => {
    const continueToApp = page.getByRole("button", { name: "Continue to app" });
    if (await continueToApp.isVisible({ timeout: 500 }).catch(() => false)) await continueToApp.click();
    await expect(page.getByRole("button", { name: "Logout" })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

function crewProfilesFromSheets(sheets: typeof sampleLogSheets) {
  return sheets.flatMap((sheet) => sheet.crew).filter((crew, index, crews) => crews.findIndex((candidate) => candidate.id === crew.id) === index).map(({ embarkationDateTime, embarkationPosition, disembarkationDateTime, disembarkationPosition, ...crew }) => crew);
}

async function openModule(page: Page, moduleName: string, expectedActionName: string | RegExp) {
  await expect(async () => {
    await page.getByRole("button", { name: moduleName }).click();
    await expect(page.getByRole("button", { name: expectedActionName })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

const samplePngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";
