import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type APIRequestContext, type APIResponse, type Page, type Response, test } from "@playwright/test";
import { defaultLogSheetShareSettings, type PersistedLogbook } from "../../app/models/logbook";
import type { TurnState } from "../../app/models/turn";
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
  registrationValidation: {
    title: "UJ-12-11-01 UJ-12-11-02 Reject incomplete registration",
    planIds: "UJ-12-11-01, UJ-12-11-02",
  },
  registration: {
    title: "UJ-01 registration and primary crew bootstrap",
    planIds: "UJ-01-01-01, UJ-01-01-02, UJ-01-01-03, UJ-12-11-03, UJ-01-02-01, UJ-01-02-02, UJ-01-02-03",
  },
  onboarding: {
    title: "UJ-12-03 Persist manual onboarding without bypassing verification",
    planIds: "UJ-12-03-01, UJ-12-03-02",
  },
  duplicateEmail: {
    title: "UJ-12-18-02 duplicate email rejects an otherwise valid signup",
    planIds: "UJ-12-18-01, UJ-12-18-02, UJ-12-18-03",
  },
  credentials: {
    title: "UJ-02 and UJ-03 verify both addresses and rotate the password",
    planIds: "UJ-01-01-04, UJ-02-01-01, UJ-02-01-02, UJ-02-02-01, UJ-02-02-02, UJ-03-02-01, UJ-03-02-02, UJ-03-02-03, UJ-03-03-01, UJ-14-01-02, UJ-03-03-02, UJ-03-03-03",
  },
  preferences: {
    title: "UJ-03-01 Persist theme and date preferences",
    planIds: "UJ-03-01-01, UJ-03-01-02",
  },
  relogin: {
    title: "UJ-03-04 Sign out and reopen a protected sheet",
    planIds: "UJ-03-04-01, UJ-03-04-02, UJ-03-04-03",
  },
  crewValidation: {
    title: "UJ-12-12 Checks crew profile requirements",
    planIds: "UJ-12-12-01, UJ-12-12-02, UJ-12-12-03, UJ-04-01-01, UJ-04-01-02, UJ-04-01-03",
  },
  logbook: {
    title: "UJ-04 to UJ-06 save crew, a two-engine boat and a manual draft",
    planIds: "UJ-04-02-01, UJ-04-02-02, UJ-05-01-01, UJ-05-01-02, UJ-05-01-03, UJ-05-01-04, UJ-06-01-01, UJ-06-01-02, UJ-06-02-01, UJ-12-14-01, UJ-12-14-02, UJ-12-14-03",
  },
  lineValidation: {
    title: "UJ-12-19 missing required line data blocks save, then correction succeeds",
    planIds: "UJ-12-19-01, UJ-12-19-02, UJ-12-19-03, UJ-12-19-04, UJ-06-02-02, UJ-12-19-05, UJ-06-01-03",
  },
  lineLifecycle: {
    title: "UJ-12-04 Edit, reorder and delete log lines",
    planIds: "UJ-12-04-01, UJ-12-04-02, UJ-12-04-03, UJ-12-04-04",
  },
  scan: {
    title: "UJ-07 upload a fixture scan and open the persisted draft",
    planIds: "UJ-07-02-01, UJ-07-01-01, UJ-07-01-02",
  },
  turns: {
    title: "UJ-08 and UJ-13 split a shared sheet, reject a stale change and merge",
    planIds: "UJ-08-01-01, UJ-08-01-02, UJ-08-02-01, UJ-08-02-02, UJ-13-04-03, UJ-08-03-01, UJ-08-03-02, UJ-08-03-03",
  },
  sheetRevision: {
    title: "UJ-12-15 Reject a stale sheet edit and retry",
    planIds: "UJ-12-15-01, UJ-12-15-02, UJ-12-15-03",
  },
  license: {
    title: "UJ-10 track a sailing license and persist its reference date",
    planIds: "UJ-10-01-01, UJ-10-01-02, UJ-10-02-01, UJ-10-02-02, UJ-12-16-01, UJ-12-16-02",
  },
  sharing: {
    title: "UJ-09 publish rows without publishing private remarks or crew",
    planIds: "UJ-09-01-01, UJ-09-01-02, UJ-09-01-03, UJ-09-02-01, UJ-09-02-02",
  },
  deletionValidation: {
    title: "UJ-12-17 Require password and exact account deletion confirmation",
    planIds: "UJ-12-17-01, UJ-12-17-02, UJ-12-17-03",
  },
  deletion: {
    title: "UJ-11 reject the wrong password, delete the account and remove its share",
    planIds: "UJ-11-01-01, UJ-11-01-02, UJ-11-02-01, UJ-11-02-02, UJ-11-03-02, UJ-11-03-01",
  },
} as const;

type JourneyStep = keyof typeof journeySteps;
type JourneyStatus = "PASSED" | "FAILED" | "SKIPPED";

test("registers, verifies, logs a passage, shares it and removes the share on deletion", async ({ page, browser }, testInfo) => {
  test.setTimeout(300_000);
  let remainingSteps = Object.keys(journeySteps).length;
  async function runStep<T>(step: JourneyStep, action: () => Promise<T>): Promise<T> {
    remainingSteps--;
    const errorCount = testInfo.errors.length;
    let status: JourneyStatus = "FAILED";
    try {
      const result = await test.step(journeySteps[step].title, action);
      if (testInfo.errors.length === errorCount) {
        status = "PASSED";
      } else if (remainingSteps > 0) {
        throw new Error(`Stopping the user journey after failed assertions in ${journeySteps[step].title}`);
      }
      return result;
    } finally {
      testInfo.annotations.push({
        type: "journey-plan-result",
        description: `${status} ${journeySteps[step].planIds}`,
      });
    }
  }

  page.setDefaultTimeout(45_000);
  await page.addInitScript(() => localStorage.setItem("ultilog-cookie-notice-acknowledged", "true"));
  await page.route(/^https:\/\/(?:tile\.openstreetmap\.org|tiles\.openseamap\.org)\//, route => route.fulfill({ status: 204 }));
  const suffix = randomUUID().slice(0, 8);
  const name = `Journey skipper ${suffix}`;
  const email = `journey-${suffix}@example.test`;
  const replacementEmail = `journey-new-${suffix}@example.test`;
  await page.route("**/api/register", route => route.continue({
    headers: { ...route.request().headers(), "x-real-ip": "192.0.2.47" },
  }));
  const visitor = await browser.newContext({ baseURL: origin });
  try {
    await runStep("registrationValidation", async () => {
      await page.goto("/register");
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(initialPassword);
      const confirmation = page.getByLabel("Confirm", { exact: true });
      const submit = page.getByRole("button", { name: "Register", exact: true });
      const nameField = page.getByLabel("Name", { exact: true });
      // ../../docs/full-user-journey-test-plan.md#uj-12-11-01
      await confirmation.fill(initialPassword);
      await submit.click();
      expect(await nameField.evaluate((field: HTMLInputElement) => field.validity.valueMissing)).toBe(true);
      await expect(page).toHaveURL(/\/register$/);
      // ../../docs/full-user-journey-test-plan.md#uj-12-11-02
      await nameField.fill(name);
      await confirmation.fill(replacementPassword);
      await submit.click();
      await expect(page.getByText("Passwords do not match.", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(/\/register$/);
    });

    const account = await runStep("registration", async () => {
      // ../../docs/full-user-journey-test-plan.md#uj-01-01-01
      // ../../docs/full-user-journey-test-plan.md#uj-01-01-02
      await page.goto("/register");
      await page.getByLabel("Name", { exact: true }).fill(name);
      await page.getByLabel("Email", { exact: true }).fill(email);
      await page.getByLabel("Password", { exact: true }).fill(initialPassword);
      await page.getByLabel("Confirm", { exact: true }).fill(initialPassword);
      // ../../docs/full-user-journey-test-plan.md#uj-01-01-03
      // ../../docs/full-user-journey-test-plan.md#uj-12-11-03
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

    const onboardingTask = (name: string) => page.locator(".onboarding-task-list li").filter({ hasText: name });
    await runStep("onboarding", async () => {
      // ../../docs/full-user-journey-test-plan.md#uj-12-03-01
      const verify = onboardingTask("Verify your email").getByRole("checkbox");
      await expect(verify).toBeDisabled();
      await expect(verify).not.toBeChecked();
      // ../../docs/full-user-journey-test-plan.md#uj-12-03-02
      const personalize = onboardingTask("Personalize your view").getByRole("checkbox");
      const saved = page.waitForResponse(response =>
        response.url().endsWith("/api/profile") && response.request().method() === "PATCH");
      await personalize.check();
      await successful(await saved);
      await page.reload();
      await expect(personalize).toBeChecked();
      await expect(verify).not.toBeChecked();
    });

    await runStep("duplicateEmail", async () => {
      const duplicatePage = await visitor.newPage();
      await duplicatePage.addInitScript(() => localStorage.setItem("ultilog-cookie-notice-acknowledged", "true"));
      await duplicatePage.route("**/api/register", route => route.continue({
        headers: { ...route.request().headers(), "x-real-ip": "192.0.2.48" },
      }));
      const duplicateName = `Different skipper ${suffix}`;
      // ../../docs/full-user-journey-test-plan.md#uj-12-18-01
      await duplicatePage.goto("/register");
      await duplicatePage.getByLabel("Name", { exact: true }).fill(duplicateName);
      const emailField = duplicatePage.getByLabel("Email", { exact: true });
      await emailField.fill(email);
      await duplicatePage.getByLabel("Password", { exact: true }).fill(replacementPassword);
      await duplicatePage.getByLabel("Confirm", { exact: true }).fill(replacementPassword);
      const submit = duplicatePage.getByRole("button", { name: "Register", exact: true });
      await submit.click();
      await expect(duplicatePage.getByText("Unable to register with the supplied details.", { exact: true })).toBeVisible();
      await expect(duplicatePage).toHaveURL(/\/register$/);
      const signedOut = await visitor.request.get("/api/profile", { maxRedirects: 0 });
      expect(signedOut.status()).toBe(307);
      expect(signedOut.headers().location).toBe("/login");
      // ../../docs/full-user-journey-test-plan.md#uj-12-18-02
      const duplicate = await visitor.request.post("/api/register", {
        headers: { "x-real-ip": "192.0.2.48" },
        data: { name: `Different skipper ${suffix}`, email: email.toUpperCase(), password: replacementPassword },
      });
      expect(duplicate.status()).toBe(400);
      expect(await duplicate.json()).toEqual({ error: "Unable to register with the supplied details." });
      // ../../docs/full-user-journey-test-plan.md#uj-12-18-03
      await login(page, email, initialPassword);
      await expect(page.getByRole("button", { name: "Continue to app" })).toBeVisible();
      await page.getByRole("button", { name: "Continue to app" }).click();
      const unusedEmail = `journey-duplicate-recovery-${suffix}@example.test`;
      await emailField.fill(unusedEmail);
      const registered = duplicatePage.waitForResponse(response =>
        new URL(response.url()).pathname === "/api/register" && response.request().method() === "POST");
      await submit.click();
      const recovered = await (await successful(await registered)).json() as { id: string };
      expect(recovered.id).not.toBe(account.id);
      await expect(duplicatePage).toHaveURL(/\/check-email/);
      expect((await book(visitor.request)).crewMembers).toMatchObject([{ name: duplicateName, isPrimary: true }]);
      expect(await readFile(`.data/playwright-mail/${unusedEmail}.eml`, "utf8")).toContain(unusedEmail);
      await visitor.clearCookies();
      await duplicatePage.close();
    });

    await runStep("credentials", async () => {
      // ../../docs/full-user-journey-test-plan.md#uj-01-01-04
      // ../../docs/full-user-journey-test-plan.md#uj-02-01-01
      await verifyEmail(page, email);
      const profile = async () => (await successful(await page.request.get("/api/profile"))).json();
      expect(await profile()).toMatchObject({ email, emailVerified: true });
      const update = async (data: object) =>
        successful(await page.request.patch("/api/profile", { headers, data }));
      // ../../docs/full-user-journey-test-plan.md#uj-02-01-02
      await page.goto("/");
      await expect(onboardingTask("Verify your email").getByRole("checkbox")).toBeChecked();
      // ../../docs/full-user-journey-test-plan.md#uj-02-02-01
      const complianceTask = onboardingTask("Read the compliance information for your country");
      await complianceTask.getByRole("button", { name: "Open", exact: true }).click();
      await expect(page).toHaveURL(/\/compliance$/);
      await expect.poll(async () => (await profile()).hasReadCompliance).toBe(true);
      // ../../docs/full-user-journey-test-plan.md#uj-02-02-02
      await page.goto("/");
      await page.reload();
      await expect(complianceTask.getByRole("checkbox")).toBeChecked();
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

    await runStep("preferences", async () => {
      await page.goto("/profile");
      // ../../docs/full-user-journey-test-plan.md#uj-03-01-01
      const theme = page.getByRole("combobox", { name: "Theme", exact: true });
      await theme.selectOption("light");
      await expect(page.locator(".app-shell")).toHaveAttribute("data-theme", "light");
      await theme.selectOption("dark");
      await expect(page.locator(".app-shell")).toHaveAttribute("data-theme", "dark");
      // ../../docs/full-user-journey-test-plan.md#uj-03-01-02
      const dateFormat = page.getByRole("combobox", { name: "Date format", exact: true });
      await dateFormat.selectOption("yyyy-MM-dd");
      await expect.poll(async () => (await (await page.request.get("/api/profile")).json()).preferences.dateFormat)
        .toBe("yyyy-MM-dd");
      await page.reload();
      await expect(dateFormat).toHaveValue("yyyy-MM-dd");
      await expect(onboardingTask("Personalize your view").getByRole("checkbox")).toBeChecked();
      await expect(theme).toHaveValue("dark");
      await expect(page.locator(".app-shell")).toHaveAttribute("data-theme", "dark");
    });

    const skipper = await runStep("crewValidation", async () => {
      const [primary] = (await book(page.request)).crewMembers;
      const { revision: initialRevision, ...identity } = primary;
      const profile = { ...identity, nationality: "Swiss", role: "Skipper", address: "Test Harbor" };
      const save = (data: object) => page.request.put(`/api/logbook/crew/${primary.id}`, { headers, data });
      const task = onboardingTask("Fill in your personal crew member item").getByRole("checkbox");

      // ../../docs/full-user-journey-test-plan.md#uj-12-12-01
      const pending = await (await successful(await save({ ...profile, revision: initialRevision, certificate: "" }))).json();
      await page.goto("/profile");
      await expect(task).not.toBeChecked();

      // ../../docs/full-user-journey-test-plan.md#uj-04-01-01
      // ../../docs/full-user-journey-test-plan.md#uj-04-01-02
      // ../../docs/full-user-journey-test-plan.md#uj-12-12-02
      const completed = { ...profile, certificate: "TEST-47" };
      await successful(await save({ ...completed, revision: pending.revision }));
      await page.reload();
      // ../../docs/full-user-journey-test-plan.md#uj-04-01-03
      await expect(task).toBeChecked();
      const saved = (await book(page.request)).crewMembers;
      expect(saved).toMatchObject([{
        id: primary.id, name, isPrimary: true, nationality: "Swiss",
        role: "Skipper", address: "Test Harbor", certificate: "TEST-47",
      }]);

      // ../../docs/full-user-journey-test-plan.md#uj-12-12-03
      await page.goto("/crew/new");
      const nameField = page.getByLabel("Name", { exact: true });
      await page.getByRole("button", { name: "Save crew", exact: true }).click();
      expect(await nameField.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
      expect((await book(page.request)).crewMembers).toEqual(saved);
      return completed;
    });

    const sheet = await runStep("logbook", async () => {
      // ../../docs/full-user-journey-test-plan.md#uj-04-02-01
      // ../../docs/full-user-journey-test-plan.md#uj-04-02-02
      const navigator = { id: randomUUID(), name: "Journey Navigator", nationality: "Swiss", role: "Navigator" };
      await successful(await page.request.post("/api/logbook/crew", { headers, data: navigator }));
      // ../../docs/full-user-journey-test-plan.md#uj-05-01-01
      // ../../docs/full-user-journey-test-plan.md#uj-05-01-02
      // ../../docs/full-user-journey-test-plan.md#uj-05-01-03
      const boat = { ...sampleBoats[1], type: "sail", name: "Journey sailboat" };
      await successful(await page.request.post("/api/logbook/boats", { headers, data: boat }));
      // ../../docs/full-user-journey-test-plan.md#uj-05-01-04
      await page.goto("/profile");
      await expect(onboardingTask("Create your first boat").getByRole("checkbox")).toBeChecked();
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
      const create = (data: object) => page.request.post("/api/logbook/sheets", { headers, data });
      // ../../docs/full-user-journey-test-plan.md#uj-12-14-01
      const { crew: _crew, ...withoutCrew } = sheet;
      expect((await create(withoutCrew)).status()).toBe(400);
      expect((await book(page.request)).sheets).toHaveLength(0);
      // ../../docs/full-user-journey-test-plan.md#uj-12-14-02
      const unknownBoat = await create({ ...sheet, boatId: randomUUID() });
      expect(unknownBoat.status()).toBe(409);
      expect(await unknownBoat.json()).toMatchObject({ code: "missing_boat" });
      expect((await book(page.request)).sheets).toHaveLength(0);
      // ../../docs/full-user-journey-test-plan.md#uj-12-14-03
      await successful(await create(sheet));
      expect(await book(page.request)).toMatchObject({
        boats: [{ id: boat.id, engines: boat.engines }],
        crewMembers: expect.arrayContaining([expect.objectContaining({ id: navigator.id }), expect.objectContaining({ id: skipper.id, certificate: skipper.certificate })]),
        sheets: [{ id: sheet.id, boatId: boat.id, crew: [{ id: skipper.id }, { id: navigator.id }] }],
      });
      return sheet;
    });

    await runStep("relogin", async () => {
      const path = `/details/${sheet.id}`;
      await page.goto(path);
      await expect(page.getByRole("heading", { name: sheet.title })).toBeVisible();
      // ../../docs/full-user-journey-test-plan.md#uj-03-04-01
      await page.getByRole("button", { name: "Logout" }).click();
      await expect(page).toHaveURL(/\/login$/);
      // ../../docs/full-user-journey-test-plan.md#uj-03-04-02
      await page.goto(path);
      await expect(page).toHaveURL(/\/login/);
      await expect(page.getByRole("heading", { name: sheet.title })).toHaveCount(0);
      // ../../docs/full-user-journey-test-plan.md#uj-03-04-03
      await login(page, replacementEmail, replacementPassword);
      await expect(page.getByRole("button", { name: "Logout" })).toBeVisible();
      await page.goto(path);
      await expect(page.getByRole("heading", { name: sheet.title })).toBeVisible();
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
      const [original] = (await book(page.request)).sheets[0].lines;
      await page.reload();
      // ../../docs/full-user-journey-test-plan.md#uj-12-19-01
      await page.getByRole("button", { name: "+ Add line", exact: true }).click();
      const draft = page.locator(".inline-line-row");
      const latitude = draft.getByLabel("Lat", { exact: true });
      await latitude.clear();
      await draft.getByLabel("Lon", { exact: true }).fill("5.65");
      await draft.locator('input[type="datetime-local"]').fill("2026-07-04T13:00");
      await draft.getByLabel("Line time zone", { exact: true }).selectOption("+02:00");
      await draft.locator('[data-line-field="logNm"]').fill("20");
      await draft.locator('[data-line-field="sailMiles"]').fill("20");
      let posts = 0;
      await page.route(`**${path}`, route => {
        if (route.request().method() === "POST") posts++;
        return route.continue();
      });
      const save = draft.getByRole("button", { name: "Save line", exact: true });
      await save.click();
      await expect(page.getByText("Date, time with timezone, latitude and longitude are required", { exact: true }).first()).toBeVisible();
      await expect(draft).toBeVisible();
      // ../../docs/full-user-journey-test-plan.md#uj-12-19-02
      expect((await book(page.request)).sheets[0].lines).toEqual([original]);
      expect(posts).toBe(0);
      // ../../docs/full-user-journey-test-plan.md#uj-12-19-03
      await latitude.fill("43.05");
      const created = page.waitForResponse(response =>
        new URL(response.url()).pathname === path && response.request().method() === "POST");
      await save.click();
      await successful(await created);
      await expect(draft).toHaveCount(0);
      await page.unroute(`**${path}`);
      await page.reload();
      await expect(page.locator(".log-lines-table tbody tr")).toHaveCount(2);
      const lines = (await book(page.request)).sheets[0].lines;
      expect(lines).toMatchObject([
        original,
        { time: sheet.route.arrived, latitude: 43.05, longitude: 5.65, logNm: 20, sailMiles: 20 },
      ]);
      const [savedFirst] = lines;
      // ../../docs/full-user-journey-test-plan.md#uj-12-19-05
      const rejected = await page.request.put(`${path}/${first.id}`, { headers, data: { ...savedFirst, longitude: null } });
      expect(rejected.status()).toBe(400);
      expect((await book(page.request)).sheets[0].lines[0]).toEqual(savedFirst);
      // ../../docs/full-user-journey-test-plan.md#uj-06-01-03
      await page.getByRole("button", { name: "Logsheet list", exact: true }).click();
      await expect(page.getByRole("link", { name: sheet.title, exact: true })).toHaveCount(1);
      await page.goto("/profile");
      await expect(page.locator(".onboarding-task-list input[type=checkbox]:checked")).toHaveCount(6);
    });

    await runStep("lineLifecycle", async () => {
      const read = async () => {
        const current = (await book(page.request)).sheets.find(candidate => candidate.id === sheet.id);
        if (!current) throw new Error("Manual sheet missing");
        return current;
      };
      const path = `/api/logbook/sheets/${sheet.id}/lines`;
      const original = await read();
      expect(original.lines).toHaveLength(2);
      const added = {
        ...original.lines[0], id: randomUUID(), time: "2026-07-04T11:00:00+02:00",
        logNm: 10, remarks: "Temporary waypoint",
      };
      await successful(await page.request.post(path, { headers, data: added }));
      const initial = (await read()).lines;
      const middle = initial.find(line => line.id === added.id);
      if (!middle?.revision) throw new Error("Missing waypoint revision");
      // ../../docs/full-user-journey-test-plan.md#uj-12-04-01
      await successful(await page.request.put(`${path}/${middle.id}`, {
        headers, data: { ...middle, remarks: "Edited waypoint" },
      }));
      const edited = (await read()).lines.find(line => line.id === middle.id);
      expect(edited).toMatchObject({ remarks: "Edited waypoint", revision: middle.revision + 1 });
      // ../../docs/full-user-journey-test-plan.md#uj-12-04-02
      const order = [added.id, ...original.lines.map(line => line.id)];
      await successful(await page.request.put(`${path}/reorder`, { headers, data: { lineIds: order } }));
      const reordered = (await read()).lines;
      expect(reordered.map(line => line.id)).toEqual(order);
      // ../../docs/full-user-journey-test-plan.md#uj-12-04-03
      await successful(await page.request.delete(`${path}/${added.id}`, {
        headers, data: { revision: reordered[0].revision },
      }));
      const remaining = await read();
      expect(remaining.lines.map(line => line.id)).toEqual(order.slice(1));
      // ../../docs/full-user-journey-test-plan.md#uj-12-04-04
      expect(remaining.metrics).toMatchObject({ totalMiles: 20 });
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
        await successful(await page.request.post(`/api/logbook/sheets/${scanned.id}/lines`, {
          headers,
          data: { ...sampleLogSheets[0].lines[0], id: randomUUID(), time: scanned.route.departed,
            latitude: 43.05, longitude: 5.65, logNm: 0, sailMiles: 0, motorMiles: 0, engineHours: {} },
        }));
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
      await page.goto("/turns");
      const cards = page.locator(".turn-card");
      const overview = cards.first();
      const preview = page.locator('.turn-editor [aria-live="polite"] > p');
      const openPreview = () => page.getByRole("button", { name: "Preview changes", exact: true }).last().click();
      const applyPreview = () => page.getByRole("button", { name: "Apply changes", exact: true }).click();
      // ../../docs/full-user-journey-test-plan.md#uj-08-01-01
      await expect(cards).toHaveCount(1);
      const showSheets = () => overview.getByRole("button", { name: "Show turn logsheets", exact: true }).click();
      const details = overview.locator(".turn-details");
      const expectBothSheets = async () => {
        await expect(details).toContainText(sheet.title);
        await expect(details).toContainText("Journey scanned passage");
        await expect(overview.locator(".turn-summary")).toContainText(/20 nm/);
      };
      await showSheets();
      await expectBothSheets();
      await expect(overview.locator(".turn-summary")).toContainText("Journey sailboat");
      await expect(overview.locator(".turn-summary")).toContainText("Journey Navigator");

      // ../../docs/full-user-journey-test-plan.md#uj-08-01-02
      const name = "Journey passage";
      await overview.locator(".turn-title-button").click();
      await page.getByLabel("Turn name", { exact: true }).fill(name);
      await page.locator(".turn-name-editor").getByRole("button", { name: "Approve change", exact: true }).click();
      await expect(overview.getByRole("button", { name, exact: true })).toBeVisible();
      await page.reload();
      await expect(overview.getByRole("button", { name, exact: true })).toBeVisible();
      await showSheets();
      await expectBothSheets();

      const original = await current();
      expect(original.turns).toHaveLength(1);
      // ../../docs/full-user-journey-test-plan.md#uj-08-02-01
      await overview.getByRole("button", { name: "Split at date and time", exact: true }).click();
      await page.locator("label.turn-custom-split").getByRole("radio").check();
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await page.locator('.turn-editor input[type="datetime-local"]').fill("2026-07-04T13:00");
      await openPreview();
      await expect(preview).toHaveCount(2);
      for (const row of await preview.all()) {
        await expect(row).toContainText("13:00");
        await expect(row).toContainText("1 Log sheets");
      }
      // ../../docs/full-user-journey-test-plan.md#uj-08-02-02
      await applyPreview();
      await expect(cards).toHaveCount(2);
      await expect(cards.first().locator(".turn-summary")).toContainText(/Total: 0 nm/i);
      await expect(cards.last().locator(".turn-summary")).toContainText(/Total: 20 nm/i);
      const split = await current();
      expect(split.turns).toHaveLength(2);
      expect(split.turns[1].start).toBe("2026-07-04T11:00:00.000Z");

      // ../../docs/full-user-journey-test-plan.md#uj-13-04-03
      const stale = await page.request.put(path, { headers, data: {
        revision: original.revision,
        operation: { action: "merge", turnId: split.turns[0].id, nextId: split.turns[1].id, name },
      } });
      expect(stale.status()).toBe(409);
      expect(await stale.json()).toMatchObject({ code: "revision_conflict" });
      expect(await current()).toEqual(split);

      // ../../docs/full-user-journey-test-plan.md#uj-08-03-01
      await cards.first().getByRole("button", { name: "View logsheets", exact: true }).click();
      await expect(page.getByRole("link", { name: "Journey scanned passage", exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: sheet.title, exact: true })).toHaveCount(0);
      // ../../docs/full-user-journey-test-plan.md#uj-08-03-02
      await page.goto("/turns");
      await cards.first().getByRole("button", { name: "Merge with previous turn", exact: true }).click();
      await page.getByLabel("Turn name", { exact: true }).fill(name);
      await openPreview();
      await expect(preview).toHaveCount(1);
      await expect(preview).toContainText("20 nm");
      await applyPreview();
      await expect(cards).toHaveCount(1);
      // ../../docs/full-user-journey-test-plan.md#uj-08-03-03
      await page.reload();
      await expect(overview.getByRole("button", { name, exact: true })).toBeVisible();
      await showSheets();
      await expectBothSheets();
      expect((await current()).turns).toMatchObject([{ name }]);
    });

    await runStep("sheetRevision", async () => {
      const read = async () => {
        const current = (await book(page.request)).sheets.find(candidate => candidate.id === sheet.id);
        if (!current?.revision) throw new Error("Manual sheet revision missing");
        return current;
      };
      const update = (revision: number, title: string) =>
        page.request.put(`/api/logbook/sheets/${sheet.id}`, { headers, data: { ...sheet, revision, title } });
      // ../../docs/full-user-journey-test-plan.md#uj-12-15-01
      const first = await read();
      const second = await read();
      expect(first.revision).toBe(second.revision);
      await successful(await update(first.revision!, "First saved title"));
      // ../../docs/full-user-journey-test-plan.md#uj-12-15-02
      const stale = await update(second.revision!, "Stale title");
      expect(stale.status()).toBe(409);
      expect(await stale.json()).toMatchObject({ code: "revision_conflict" });
      expect((await read()).title).toBe("First saved title");
      // ../../docs/full-user-journey-test-plan.md#uj-12-15-03
      await successful(await update((await read()).revision!, sheet.title));
      expect((await read()).title).toBe(sheet.title);
    });

    await runStep("license", async () => {
      const licenseId = "ch-hochseeausweis-sail";
      const update = async (data: object) =>
        successful(await page.request.patch("/api/compliance", { headers, data: { licenseId, ...data } }));
      // ../../docs/full-user-journey-test-plan.md#uj-10-01-01
      // ../../docs/full-user-journey-test-plan.md#uj-10-01-02
      await update({ action: "select-license", selected: true });
      await update({ action: "license-start-date", startDate: "2026-06-30" });
      // ../../docs/full-user-journey-test-plan.md#uj-12-16-01
      const invalid = await page.request.patch("/api/compliance", {
        headers,
        data: { action: "license-start-date", licenseId, startDate: "2026-02-30" },
      });
      expect(invalid.status()).toBe(400);
      const before = await (await successful(await page.request.get("/api/compliance"))).json();
      expect(before.licenses).toMatchObject([{ licenseId, startDate: "2026-06-30" }]);
      // ../../docs/full-user-journey-test-plan.md#uj-12-16-02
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
      const shared = JSON.stringify(await published.json());
      // ../../docs/full-user-journey-test-plan.md#uj-09-01-03
      const publicUrl = `/share/${account.id}/${sheet.id}`;
      // ../../docs/full-user-journey-test-plan.md#uj-09-02-01
      const publicPage = await visitor.newPage();
      await publicPage.goto(publicUrl);
      await expect(publicPage.getByRole("heading", { name: sheet.title })).toBeVisible();
      await expect(publicPage.locator(".log-lines-table tbody tr")).toHaveCount(2);
      await expect(publicPage.getByText(sheet.remarks, { exact: true })).toHaveCount(0);
      await expect(publicPage.getByText("Journey Navigator", { exact: true })).toHaveCount(0);
      await publicPage.close();
      expect(shared).toContain(sheet.title);
      expect(shared).toContain("logNm");
      expect(shared).not.toContain(sheet.remarks);
      expect(shared).not.toContain("Journey Navigator");
    });

    const deleteForm = page.locator("form").filter({ has: page.getByRole("heading", { name: "Delete account", exact: true }) });
    const confirmation = deleteForm.getByLabel("Type DELETE to confirm", { exact: true });
    const deleteButton = deleteForm.getByRole("button", { name: "Delete", exact: true });
    await runStep("deletionValidation", async () => {
      await page.goto("/profile");
      // ../../docs/full-user-journey-test-plan.md#uj-12-17-01
      await confirmation.fill("DELETE");
      await deleteButton.click();
      expect(await deleteForm.locator('input[type="password"]').evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
      // ../../docs/full-user-journey-test-plan.md#uj-12-17-02
      await deleteForm.getByLabel("Current password", { exact: true }).fill(replacementPassword);
      await confirmation.fill("delete");
      await deleteButton.click();
      await expect(page.getByText('Type "DELETE" to confirm account deletion.', { exact: true })).toBeVisible();
      // ../../docs/full-user-journey-test-plan.md#uj-12-17-03
      await page.reload();
      await expect(deleteButton).toBeVisible();
      expect((await page.request.get("/api/profile")).ok()).toBeTruthy();
      expect((await visitor.request.get(sharePath)).status()).toBe(200);
    });

    await runStep("deletion", async () => {
      const submitDeletion = async (password: string) => {
        await deleteForm.getByLabel("Current password", { exact: true }).fill(password);
        await confirmation.fill("DELETE");
        const response = page.waitForResponse(response =>
          response.url().endsWith("/api/profile") && response.request().method() === "DELETE");
        await deleteButton.click();
        return response;
      };
      // ../../docs/full-user-journey-test-plan.md#uj-11-01-01
      expect((await submitDeletion(initialPassword)).status()).toBe(400);
      // ../../docs/full-user-journey-test-plan.md#uj-11-01-02
      await page.goto(`/details/${sheet.id}`);
      await expect(page.getByRole("heading", { name: sheet.title })).toBeVisible();
      expect((await visitor.request.get(sharePath)).status()).toBe(200);
      // ../../docs/full-user-journey-test-plan.md#uj-11-02-01
      await page.goto("/profile");
      await successful(await submitDeletion(replacementPassword));
      await expect(page).toHaveURL(/\/register$/);
      // ../../docs/full-user-journey-test-plan.md#uj-11-02-02
      await login(page, replacementEmail, replacementPassword);
      await expect(page.getByText("Invalid email or password.", { exact: true })).toBeVisible();
      await page.goto(`/details/${sheet.id}`);
      await expect(page).toHaveURL(/\/login/);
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
});
