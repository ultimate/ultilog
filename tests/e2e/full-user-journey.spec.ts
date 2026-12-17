import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type APIRequestContext, type APIResponse, type Page, type Response, test } from "@playwright/test";
import { defaultLogSheetShareSettings, type PersistedLogbook } from "../../app/models/logbook";
import type { TurnAction, TurnState } from "../../app/models/turn";
import { sampleBoats, sampleLogSheets } from "../fixtures/logbook";

// References identify the plan steps exercised here, including API equivalents of UI actions.
const origin = "http://127.0.0.1:3000";
const headers = { Origin: origin };
const initialPassword = "correct horse battery staple";
const replacementPassword = "another valid test password phrase";

async function successful<T extends APIResponse | Response>(response: T) {
  expect(response.ok(), `${response.status()} ${await response.text()}`).toBe(true);
  return response;
}

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
}

async function verifyEmail(page: Page, email: string) {
  const message = await readFile(`.data/playwright-mail/${email}.eml`, "utf8");
  const verificationPath = message.replace(/=\n/g, "").replace(/=3D/g, "=")
    .match(/\/verify-email\?token=[a-zA-Z0-9_-]+/)?.[0];
  if (!verificationPath) throw new Error("Verification link missing from local test mailbox");
  const result = page.waitForResponse(response =>
    new URL(response.url()).pathname === "/api/email-verification/confirm");
  await page.goto(verificationPath);
  expect((await result).status()).toBe(200);
}

async function book(request: APIRequestContext): Promise<PersistedLogbook> {
  return (await successful(await request.get("/api/logbook"))).json();
}

const journeySteps = {
  registration: {
    title: "UJ-01 registration and primary crew bootstrap",
    planIds: "UJ-01-01-01, UJ-01-01-02, UJ-01-01-03, UJ-01-02-01, UJ-01-02-02, UJ-01-02-03",
  },
  duplicateEmail: {
    title: "UJ-12-18-02 duplicate email rejects an otherwise valid signup",
    planIds: "UJ-12-18-02",
  },
  credentials: {
    title: "UJ-02 and UJ-03 verify both addresses and rotate the password",
    planIds: "UJ-01-01-04, UJ-02-01-01, UJ-03-02-01, UJ-03-02-02, UJ-03-02-03, UJ-03-03-01, UJ-14-01-02, UJ-03-03-02, UJ-03-03-03",
  },
  logbook: {
    title: "UJ-04 to UJ-06 save crew, a two-engine boat and a manual draft",
    planIds: "UJ-04-01-01, UJ-04-01-02, UJ-04-02-01, UJ-04-02-02, UJ-05-01-01, UJ-05-01-02, UJ-05-01-03, UJ-06-01-01, UJ-06-01-02, UJ-06-02-01",
  },
  lineValidation: {
    title: "UJ-12-19 missing required line data blocks save, then correction succeeds",
    planIds: "UJ-12-19-04, UJ-06-02-02, UJ-12-19-05",
  },
  scan: {
    title: "UJ-07 upload a fixture scan and open the persisted draft",
    planIds: "UJ-07-02-01, UJ-07-01-01, UJ-07-01-02",
  },
  turns: {
    title: "UJ-08 and UJ-13 split a shared sheet, reject a stale change and merge",
    planIds: "UJ-08-02-02, UJ-13-04-03, UJ-08-03-02, UJ-08-03-03",
  },
  license: {
    title: "UJ-10 track a sailing license and persist its reference date",
    planIds: "UJ-10-01-01, UJ-10-01-02, UJ-10-02-01, UJ-10-02-02",
  },
  sharing: {
    title: "UJ-09 publish rows without publishing private remarks or crew",
    planIds: "UJ-09-01-01, UJ-09-01-02, UJ-09-02-02",
  },
  deletion: {
    title: "UJ-11 reject the wrong password, delete the account and remove its share",
    planIds: "UJ-11-01-01, UJ-11-01-02, UJ-11-02-01, UJ-11-02-02, UJ-11-03-02, UJ-11-03-01",
  },
} as const;

type JourneyStep = keyof typeof journeySteps;
type JourneyStatus = "PASSED" | "FAILED" | "SKIPPED";

type VitestReport = {
  testResults: Array<{
    assertionResults: Array<{ ancestorTitles: string[]; title: string; status: string }>;
  }>;
};

async function liveScannerCases(): Promise<Array<[string, JourneyStatus]>> {
  const reportPath = process.env.PR_TEST_REPORT;
  if (!reportPath) return [];

  const report = JSON.parse(await readFile(reportPath, "utf8")) as VitestReport;
  return report.testResults.flatMap(({ assertionResults }) => assertionResults.flatMap<[string, JourneyStatus]>(assertion => {
    const fixture = /^extracts expected core values from (.+)$/.exec(assertion.title)?.[1];
    if (!fixture || !assertion.ancestorTitles.includes("live logbook scanner image fixtures")) return [];

    const status: JourneyStatus = assertion.status === "passed" ? "PASSED"
      : assertion.status === "failed" ? "FAILED" : "SKIPPED";
    return [[`OPENAI/${fixture}`, status]];
  }));
}

async function logJourneyCases(outcomes: ReadonlyMap<JourneyStep, JourneyStatus>) {
  const cases = new Map<string, JourneyStatus[]>();
  for (const step of Object.keys(journeySteps) as JourneyStep[]) {
    const caseIds = new Set(journeySteps[step].planIds.split(", ").map(id => id.slice(0, -3)));
    for (const id of caseIds) {
      const statuses = cases.get(id) ?? [];
      statuses.push(outcomes.get(step) ?? "SKIPPED");
      cases.set(id, statuses);
    }
  }

  for (const [id, status] of await liveScannerCases()) cases.set(id, [status]);

  const width = Math.max("Case ID".length, ...Array.from(cases.keys(), id => id.length)) + 2;
  // Start on a new line even when Playwright's dot reporter has printed progress.
  const rows = ["", `${"Case ID".padEnd(width)}| Status`, `${"-".repeat(width)}|--------`];
  const sortedCases = [...cases].sort(([first], [second]) => first.localeCompare(second));
  for (const [id, statuses] of sortedCases) {
    const status = statuses.includes("FAILED") ? "FAILED" : statuses.includes("SKIPPED") ? "SKIPPED" : "PASSED";
    rows.push(`${id.padEnd(width)}| ${status}`);
  }
  console.log(rows.join("\n"));
}

test("registers, verifies, logs a passage, shares it and removes the share on deletion", async ({ page, browser }, testInfo) => {
  test.setTimeout(300_000);
  const outcomes = new Map<JourneyStep, JourneyStatus>();
  async function runStep<T>(step: JourneyStep, action: () => Promise<T>): Promise<T> {
    const errorCount = testInfo.errors.length;
    let status: JourneyStatus = "FAILED";
    try {
      const result = await test.step(journeySteps[step].title, action);
      if (testInfo.errors.length === errorCount) {
        status = "PASSED";
      } else if (outcomes.size + 1 < Object.keys(journeySteps).length) {
        throw new Error(`Stopping the user journey after failed assertions in ${journeySteps[step].title}`);
      }
      return result;
    } finally {
      outcomes.set(step, status);
    }
  }

  try {
    page.setDefaultTimeout(45_000);
    await page.addInitScript(() => localStorage.setItem("ultilog-cookie-notice-acknowledged", "true"));
    const suffix = randomUUID().slice(0, 8);
    const name = `Journey skipper ${suffix}`;
    const email = `journey-${suffix}@example.test`;
    const replacementEmail = `journey-new-${suffix}@example.test`;
    await page.route("**/api/register", route => route.continue({
      headers: { ...route.request().headers(), "x-real-ip": "192.0.2.47" },
    }));
    const visitor = await browser.newContext({ baseURL: origin });
    try {
      const account = await runStep("registration", async () => {
        // ../../docs/full-user-journey-test-plan.md#uj-01-01-01
        // ../../docs/full-user-journey-test-plan.md#uj-01-01-02
        await page.goto("/register");
        await page.getByLabel("Name", { exact: true }).fill(name);
        await page.getByLabel("Email", { exact: true }).fill(email);
        await page.getByLabel("Password", { exact: true }).fill(initialPassword);
        await page.getByLabel("Confirm", { exact: true }).fill(initialPassword);
        // ../../docs/full-user-journey-test-plan.md#uj-01-01-03
        const registered = page.waitForResponse(response =>
          new URL(response.url()).pathname === "/api/register" && response.request().method() === "POST");
        await page.getByRole("button", { name: "Register", exact: true }).click();
        const user = await (await successful(await registered)).json() as { id: string };
        await expect(page).toHaveURL(/\/check-email/, { timeout: 45_000 });
        // ../../docs/full-user-journey-test-plan.md#uj-01-02-01
        await page.getByRole("button", { name: "Continue to app" }).click();
        await expect(page.getByRole("heading", { name: "Onboarding checklist" })).toBeVisible({ timeout: 45_000 });
        // ../../docs/full-user-journey-test-plan.md#uj-01-02-02
        // ../../docs/full-user-journey-test-plan.md#uj-01-02-03
        expect(await book(page.request)).toMatchObject({
          boats: [], sheets: [], crewMembers: [{ name, isPrimary: true }],
        });
        return user;
      });

      await runStep("duplicateEmail", async () => {
        // ../../docs/full-user-journey-test-plan.md#uj-12-18-02
        const duplicate = await visitor.request.post("/api/register", {
          headers: { "x-real-ip": "192.0.2.47" },
          data: { name: `Different skipper ${suffix}`, email: email.toUpperCase(), password: replacementPassword },
        });
        expect(duplicate.status()).toBe(400);
        expect(await duplicate.json()).toEqual({ error: "Unable to register with the supplied details." });
      });

      await runStep("credentials", async () => {
        // ../../docs/full-user-journey-test-plan.md#uj-01-01-04
        // ../../docs/full-user-journey-test-plan.md#uj-02-01-01
        await verifyEmail(page, email);
        const profile = async () => (await successful(await page.request.get("/api/profile"))).json();
        expect(await profile()).toMatchObject({ email, emailVerified: true });
        const update = async (data: object) =>
          successful(await page.request.patch("/api/profile", { headers, data }));
        await update({ action: "compliance-read" });
        await update({ action: "preferences", preferences: { theme: "dark" } });
        expect(await profile()).toMatchObject({ hasReadCompliance: true, theme: "dark" });
        // ../../docs/full-user-journey-test-plan.md#uj-03-02-01
        await update({ action: "email", email: replacementEmail, currentPassword: initialPassword });
        expect(await profile()).toMatchObject({ email: replacementEmail, emailVerified: false });
        // ../../docs/full-user-journey-test-plan.md#uj-03-02-02
        // ../../docs/full-user-journey-test-plan.md#uj-03-02-03
        await verifyEmail(page, replacementEmail);
        expect(await profile()).toMatchObject({ email: replacementEmail, emailVerified: true });
        // ../../docs/full-user-journey-test-plan.md#uj-03-03-01
        // ../../docs/full-user-journey-test-plan.md#uj-14-01-02
        await update({ action: "password", currentPassword: initialPassword, newPassword: replacementPassword });
        expect((await page.request.get("/api/profile")).status()).toBe(401);
        // ../../docs/full-user-journey-test-plan.md#uj-03-03-02
        await login(page, replacementEmail, initialPassword);
        await expect(page.getByText("Invalid email or password.", { exact: true })).toBeVisible();
        // ../../docs/full-user-journey-test-plan.md#uj-03-03-03
        await login(page, replacementEmail, replacementPassword);
        await expect(page.getByRole("button", { name: "Logout" })).toBeVisible({ timeout: 45_000 });
        expect(await profile()).toMatchObject({ email: replacementEmail, emailVerified: true, theme: "dark" });
      });

      const sheet = await runStep("logbook", async () => {
        // ../../docs/full-user-journey-test-plan.md#uj-04-01-01
        // ../../docs/full-user-journey-test-plan.md#uj-04-01-02
        const [primary] = (await book(page.request)).crewMembers;
        const skipper = { ...primary, nationality: "Swiss", role: "Skipper", address: "Test Harbor", certificate: "TEST-47" };
        await successful(await page.request.put(`/api/logbook/crew/${primary.id}`, { headers, data: skipper }));
        // ../../docs/full-user-journey-test-plan.md#uj-04-02-01
        // ../../docs/full-user-journey-test-plan.md#uj-04-02-02
        const navigator = { id: randomUUID(), name: "Journey Navigator", nationality: "Swiss", role: "Navigator" };
        await successful(await page.request.post("/api/logbook/crew", { headers, data: navigator }));
        // ../../docs/full-user-journey-test-plan.md#uj-05-01-01
        // ../../docs/full-user-journey-test-plan.md#uj-05-01-02
        // ../../docs/full-user-journey-test-plan.md#uj-05-01-03
        const boat = { ...sampleBoats[1], type: "sail", name: "Journey sailboat" };
        await successful(await page.request.post("/api/logbook/boats", { headers, data: boat }));
        // ../../docs/full-user-journey-test-plan.md#uj-06-01-01
        // ../../docs/full-user-journey-test-plan.md#uj-06-01-02
        // ../../docs/full-user-journey-test-plan.md#uj-06-02-01
        const sheet = {
          id: randomUUID(),
          title: "Journey manual passage",
          status: "Draft",
          boatId: boat.id,
          route: { from: "Test Harbor", to: "Test Anchorage", departed: "2026-07-04T09:00:00+02:00", arrived: "2026-07-04T13:00:00+02:00" },
          crew: [skipper, navigator].map(({ id }) => ({
            id, embarkationDateTime: "2026-07-04T09:00:00+02:00", embarkationPosition: "Test Harbor",
            disembarkationDateTime: "2026-07-04T13:00:00+02:00", disembarkationPosition: "Test Anchorage",
          })),
          technicalChecks: [],
          remarks: "Private journey remark",
        };
        await successful(await page.request.post("/api/logbook/sheets", { headers, data: sheet }));
        expect(await book(page.request)).toMatchObject({
          boats: [{ id: boat.id, engines: boat.engines }],
          crewMembers: expect.arrayContaining([expect.objectContaining({ id: navigator.id }), expect.objectContaining({ id: skipper.id, certificate: skipper.certificate })]),
          sheets: [{ id: sheet.id, boatId: boat.id, crew: [{ id: skipper.id }, { id: navigator.id }] }],
        });
        return sheet;
      });

      await runStep("lineValidation", async () => {
        const path = `/api/logbook/sheets/${sheet.id}/lines`;
        const first = {
          ...sampleLogSheets[0].lines[0], id: randomUUID(), time: sheet.route.departed,
          latitude: 43.3, longitude: 5.35, logNm: 0, sailMiles: 0, motorMiles: 0, engineHours: {},
        };
        // ../../docs/full-user-journey-test-plan.md#uj-12-19-04
        for (const invalid of [{ latitude: null }, { longitude: null }, { time: "" }, { time: "2026-07-04T09:00:00" }, { latitude: 91 }, { longitude: 181 }]) {
          const response = await page.request.post(path, { headers, data: { ...first, ...invalid } });
          expect(response.status(), JSON.stringify(invalid)).toBe(400);
          expect(await response.json()).toMatchObject({ code: "invalid_payload" });
        }
        expect((await book(page.request)).sheets[0].lines).toHaveLength(0);
        // ../../docs/full-user-journey-test-plan.md#uj-06-02-02
        await successful(await page.request.post(path, { headers, data: first }));
        const second = { ...first, id: randomUUID(), time: sheet.route.arrived, latitude: 43.05, longitude: 5.65, logNm: 20, sailMiles: 20 };
        await successful(await page.request.post(path, { headers, data: second }));
        const [savedFirst, savedSecond] = (await book(page.request)).sheets[0].lines;
        expect(savedSecond).toMatchObject({ id: second.id, logNm: 20 });
        // ../../docs/full-user-journey-test-plan.md#uj-12-19-05
        const rejected = await page.request.put(`${path}/${first.id}`, { headers, data: { ...savedFirst, longitude: null } });
        expect(rejected.status()).toBe(400);
        expect((await book(page.request)).sheets[0].lines[0]).toEqual(savedFirst);
      });

      await runStep("scan", async () => {
        const scanned = {
          ...sheet,
          id: randomUUID(),
          title: "Journey scanned passage",
          source: "scanner",
          verificationNote: "Verify the scanned passage before locking.",
          route: { ...sheet.route, departed: sheet.route.arrived, arrived: "2026-07-04T15:00:00+02:00" },
          crew: [],
        };
        // ../../docs/full-user-journey-test-plan.md#uj-07-02-01
        await page.route("**/api/logbook/scanner", async route => {
          expect(route.request().method()).toBe("POST");
          await successful(await page.request.post("/api/logbook/sheets", { headers, data: scanned }));
          await route.fulfill({ status: 201, json: { sheetId: scanned.id } });
        });
        await page.reload();
        await page.getByRole("button", { name: "Logsheet list", exact: true }).click();
        await page.getByRole("button", { name: "Scan / Import" }).click();
        // ../../docs/full-user-journey-test-plan.md#uj-07-01-01
        const chooser = page.waitForEvent("filechooser");
        await page.getByRole("button", { name: "Import photos" }).click();
        await (await chooser).setFiles("tests/fixtures/logbook-scanner/ultilog-en-full/scanned.png");
        const upload = page.getByRole("button", { name: "Continue and upload" });
        await expect(upload).toBeDisabled();
        // ../../docs/full-user-journey-test-plan.md#uj-07-01-02
        await page.getByRole("checkbox", { name: "I have read and agree to the privacy notice." }).check();
        await upload.click();
        await expect(page.getByRole("heading", { name: scanned.title })).toBeVisible();
        expect((await book(page.request)).sheets).toEqual(expect.arrayContaining([
          expect.objectContaining({ id: sheet.id, title: sheet.title }),
          expect.objectContaining({ id: scanned.id, source: "scanner", status: "Draft" }),
        ]));
      });

      await runStep("turns", async () => {
        const path = "/api/logbook/turns";
        const current = async (): Promise<TurnState> => (await successful(await page.request.get(path))).json();
        const apply = (revision: number, operation: TurnAction) => page.request.put(path, { headers, data: { revision, operation } });
        const original = await current();
        expect(original.turns).toHaveLength(1);
        // ../../docs/full-user-journey-test-plan.md#uj-08-02-02
        await successful(await apply(original.revision, { action: "split", turnId: original.turns[0].id, at: "2026-07-04T11:00:00+02:00" }));
        const split = await current();
        expect(split.turns).toHaveLength(2);
        const merge = { action: "merge", turnId: split.turns[0].id, nextId: split.turns[1].id, name: "Journey passage" } as const;
        // ../../docs/full-user-journey-test-plan.md#uj-13-04-03
        const stale = await apply(original.revision, merge);
        expect(stale.status()).toBe(409);
        expect(await stale.json()).toMatchObject({ code: "revision_conflict" });
        expect(await current()).toEqual(split);
        // ../../docs/full-user-journey-test-plan.md#uj-08-03-02
        // ../../docs/full-user-journey-test-plan.md#uj-08-03-03
        await successful(await apply(split.revision, merge));
        expect((await current()).turns).toMatchObject([{ name: "Journey passage" }]);
      });

      await runStep("license", async () => {
        const licenseId = "ch-hochseeausweis-sail";
        const update = async (data: object) =>
          successful(await page.request.patch("/api/compliance", { headers, data: { licenseId, ...data } }));
        // ../../docs/full-user-journey-test-plan.md#uj-10-01-01
        // ../../docs/full-user-journey-test-plan.md#uj-10-01-02
        await update({ action: "select-license", selected: true });
        await update({ action: "license-start-date", startDate: "2026-07-01" });
        // ../../docs/full-user-journey-test-plan.md#uj-10-02-01
        // ../../docs/full-user-journey-test-plan.md#uj-10-02-02
        await update({ action: "manual-requirement", requirementId: "ch-hochseeausweis-sail-handwritten-logbook", completed: true });
        expect(await (await successful(await page.request.get("/api/compliance"))).json()).toMatchObject({
          licenses: [{ licenseId, startDate: "2026-07-01", completedManualRequirementIds: ["ch-hochseeausweis-sail-handwritten-logbook"] }],
        });
        await page.reload();
        await page.getByRole("button", { name: "Compliance", exact: true }).click();
        const mileage = page.locator(".requirement-row").filter({ has: page.locator("#requirement-copy-ch-7-a-2-1") });
        await expect(mileage.locator(".requirement-progress dd").first()).toHaveText("20");
      });

      const sharePath = `/api/shared/logbooks/${account.id}/${sheet.id}`;
      await runStep("sharing", async () => {
        // ../../docs/full-user-journey-test-plan.md#uj-09-01-01
        expect((await visitor.request.get(sharePath)).status()).toBe(404);
        // ../../docs/full-user-journey-test-plan.md#uj-09-01-02
        const saved = (await book(page.request)).sheets.find(item => item.id === sheet.id);
        if (!saved) throw new Error("Manual sheet missing before sharing");
        await successful(await page.request.put(`/api/logbook/sheets/${sheet.id}`, {
          headers,
          data: { ...sheet, revision: saved.revision, share: { ...defaultLogSheetShareSettings, masterData: "public", logLines: "public" } },
        }));
        // ../../docs/full-user-journey-test-plan.md#uj-09-02-02
        const published = await successful(await visitor.request.get(sharePath));
        const shared = await published.text();
        expect(shared).toContain(sheet.title);
        expect(shared).toContain("logNm");
        expect(shared).not.toContain(sheet.remarks);
        expect(shared).not.toContain("Journey Navigator");
      });

      await runStep("deletion", async () => {
        const remove = (currentPassword: string) => page.request.delete("/api/profile", { headers, data: { currentPassword } });
        // ../../docs/full-user-journey-test-plan.md#uj-11-01-01
        // ../../docs/full-user-journey-test-plan.md#uj-11-01-02
        expect((await remove(initialPassword)).status()).toBe(400);
        expect((await visitor.request.get(sharePath)).status()).toBe(200);
        // ../../docs/full-user-journey-test-plan.md#uj-11-02-01
        // ../../docs/full-user-journey-test-plan.md#uj-11-02-02
        await successful(await remove(replacementPassword));
        expect((await page.request.get("/api/profile")).status()).toBe(401);
        // ../../docs/full-user-journey-test-plan.md#uj-11-03-02
        expect.soft((await visitor.request.get(sharePath)).status(), "deleted share API must return 404").toBe(404);
        // ../../docs/full-user-journey-test-plan.md#uj-11-03-01
        const publicPage = await visitor.newPage();
        await publicPage.goto(`/share/${account.id}/${sheet.id}`);
        await expect(publicPage.getByRole("heading", { name: "Logbook not available" })).toBeVisible();
        await expect(publicPage.getByText(sheet.title, { exact: true })).toHaveCount(0);
      });
    } finally {
      await visitor.close();
    }
  } finally {
    await logJourneyCases(outcomes);
  }
});
