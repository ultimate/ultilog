import { expect, type Page, type Response, test } from "@playwright/test";

// Next's CI dev server can briefly restart a request after a client-side
// navigation; leave enough time for the persistence and relogin assertions.
test.setTimeout(180_000);

test("persists user-created crew, boat, and logbook sheets across refresh and relogin", async ({ page }) => {
  const unique = Date.now().toString(36);
  const email = `e2e-${unique}@example.test`;
  const password = "correct horse battery staple";
  const crewName = `Crew ${unique}`;
  const boatName = `Boat ${unique}`;
  const sheetTitle = `Sheet ${unique}`;

  const registerResponse = await page.request.post("/api/register", {
    data: { name: `E2E Skipper ${unique}`, email, password },
  });
  expect(registerResponse.ok()).toBeTruthy();

  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await clickButton(page, "Log in");
  await expectLoggedIn(page);
  await expect(page.getByRole("heading", { name: "Onboarding checklist" })).toBeVisible();
  await expect(page.getByText("Read the compliance information for your country")).toBeVisible();
  await expect(page.getByText("Create your first boat")).toBeVisible();
  await openModule(page, "Logsheet list", "+ New sheet");
  await expect(page.getByRole("link", { name: "Ionian training passage · Day 3", exact: true })).toHaveCount(0);

  await openModule(page, "Crew manager", "New crew");
  await clickButton(page, "New crew");
  const crewForm = page.locator("form").filter({ hasText: "New crew" });
  await crewForm.getByLabel("Name", { exact: true }).fill(crewName);
  await crewForm.getByLabel("Nationality").fill("Swiss");
  await crewForm.getByLabel("Role").fill("Navigator");
  const crewSave = waitForFocusedLogbookSave(page, "crew");
  await clickButton(page, "Save crew");
  await expectSuccessfulSave(crewSave);
  await expect(page.getByText(crewName)).toBeVisible();

  await openModule(page, "Boat manager", "New boat");
  await clickButton(page, "New boat");
  const boatForm = page.locator("form").filter({ hasText: "New boat" });
  await boatForm.getByLabel("Name", { exact: true }).fill(boatName);
  await boatForm.getByLabel("Registration").fill(`REG-${unique}`);
  await boatForm.getByLabel("Flag state").selectOption("CH");
  await boatForm.getByLabel("Home port").fill("Basel");
  await boatForm.getByLabel("Owner").fill("E2E Owner");
  const boatSave = waitForFocusedLogbookSave(page, "boats");
  await clickButton(page, "Create boat");
  await expectSuccessfulSave(boatSave);
  await expect(boatForm).toBeHidden();
  await expect(page.getByText(boatName)).toBeVisible();

  await page.getByRole("button", { name: new RegExp(boatName) }).click();
  const editBoatForm = page.locator("form").filter({ hasText: "Boat form" });
  await editBoatForm.getByLabel("Owner").fill("Updated E2E Owner");
  await editBoatForm.getByRole("searchbox", { name: "Search countries" }).fill("Germany");
  await editBoatForm.getByLabel("Flag state").selectOption("DE");
  const boatUpdate = waitForFocusedLogbookSave(page, "boats");
  await clickButton(page, "Save boat");
  const boatUpdateResponse = await expectSuccessfulSave(boatUpdate);
  expect((await boatUpdateResponse.request().postDataJSON()).flagState).toBe("DE");
  await expect.poll(async () => {
    const response = await page.request.get("/api/logbook");
    const persisted = await response.json() as { boats: Array<{ name: string; owner: string; flagState: string }> };
    return persisted.boats.find((boat) => boat.name === boatName);
  }).toMatchObject({ owner: "Updated E2E Owner", flagState: "DE" });

  await openModule(page, "Logsheet list", "+ New sheet");
  await clickButton(page, "+ New sheet");
  const sheetForm = page.locator("form").filter({ hasText: "New sheet" });
  await sheetForm.getByLabel("Title").fill(sheetTitle);
  await sheetForm.getByLabel("Boat").selectOption({ label: boatName });
  await sheetForm.getByLabel("From position").fill("Port A");
  await sheetForm.getByLabel("To position").fill("Port B");
  await sheetForm.getByLabel("Choose date and time: From datetime", { exact: true }).fill("2026-11-17T15:51");
  await sheetForm.getByLabel("Choose date and time: To datetime", { exact: true }).fill("2026-11-17T21:51");
  await sheetForm.getByRole("combobox", { name: "From time zone", exact: true }).selectOption("+01:00");
  await sheetForm.getByRole("combobox", { name: "To time zone", exact: true }).selectOption("+01:00");
  const sheetSave = waitForFocusedLogbookSave(page, "sheets");
  await clickButton(page, "Save");
  await expectSuccessfulSave(sheetSave);
  await expect(page.getByRole("heading", { name: sheetTitle })).toBeVisible();
  await expect(page.getByText(`1. ⭐ Skipper · E2E Skipper ${unique}`)).toBeVisible();
  const storedSheet = async () => (await (await page.request.get("/api/logbook")).json()).sheets.find((sheet: { title: string }) => sheet.title === sheetTitle);
  const initialSheet = await storedSheet();
  expect(initialSheet.crew[0].embarkationDateTime).toBe(initialSheet.route.departed);
  expect(initialSheet.crew[0].disembarkationDateTime).toBe(initialSheet.route.arrived);
  expect(initialSheet.crew[0].embarkationDateTime).toBe("2026-11-17T15:51:00+01:00");

  const crewSelector = page.getByRole("combobox", { name: "Add crew member", exact: true });
  await crewSelector.fill(crewName);
  const addCrewSave = waitForFocusedLogbookSave(page, "sheets");
  await page.getByRole("option", { name: crewName, exact: true }).click();
  await expectSuccessfulSave(addCrewSave);
  await expect(crewSelector).toHaveValue("");
  const addedCrewRow = page.locator("li").filter({ hasText: `2. ${crewName}` });
  await expect(addedCrewRow).toBeVisible();
  const withAddedCrew = await storedSheet();
  const addedCrew = withAddedCrew.crew.find((member: { name: string }) => member.name === crewName);
  expect(addedCrew.embarkationDateTime).toBe(withAddedCrew.route.departed);
  expect(addedCrew.disembarkationDateTime).toBe(withAddedCrew.route.arrived);
  const deleteSave = waitForFocusedLogbookSave(page, "sheets");
  await addedCrewRow.getByRole("button", { name: `Delete ${crewName}` }).click();
  await expectSuccessfulSave(deleteSave);
  await expect(addedCrewRow).toBeHidden();

  await page.reload();
  await expectLoggedIn(page);
  await assertCreatedItemsVisible(page, { crewName, boatName, sheetTitle });

  await clickButton(page, "Logout");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await clickButton(page, "Log in");
  await expectLoggedIn(page);
  await assertCreatedItemsVisible(page, { crewName, boatName, sheetTitle });
});

async function assertCreatedItemsVisible(page: Page, items: { crewName: string; boatName: string; sheetTitle: string }) {
  await openModule(page, "Logsheet list", "+ New sheet");
  await expect(page.getByRole("link", { name: items.sheetTitle, exact: true })).toBeVisible();

  await openModule(page, "Boat manager", "New boat");
  await expect(page.getByText(items.boatName)).toBeVisible();

  await openModule(page, "Crew manager", "New crew");
  await expect(page.getByText(items.crewName)).toBeVisible();
}

async function openModule(page: Page, moduleName: string, expectedActionName: string | RegExp) {
  await expect(async () => {
    await page.getByRole("button", { name: moduleName }).click();
    await expect(page.getByRole("button", { name: expectedActionName })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

function waitForFocusedLogbookSave(page: Page, collection: "boats" | "crew" | "sheets") {
  return page.waitForResponse((response) => {
    const path = new URL(response.url()).pathname;
    return (path === `/api/logbook/${collection}` || path.startsWith(`/api/logbook/${collection}/`))
      && ["POST", "PUT", "DELETE"].includes(response.request().method());
  });
}

async function expectSuccessfulSave(responsePromise: Promise<Response>) {
  const response = await responsePromise;
  expect(response.ok(), await response.text()).toBeTruthy();
  return response;
}

async function clickButton(page: Page, name: string | RegExp) {
  await expect(async () => {
    const button = page.getByRole("button", { name });
    await expect(button).toBeVisible({ timeout: 2_000 });
    await expect(button).toBeEnabled({ timeout: 2_000 });
    await button.click();
  }).toPass({ timeout: 15_000 });
}

async function expectLoggedIn(page: Page) {
  await expect(async () => {
    const continueToApp = page.getByRole("button", { name: "Continue to app" });
    if (await continueToApp.isVisible({ timeout: 500 }).catch(() => false)) await continueToApp.click();
    await expect(page.getByRole("button", { name: "Logout" })).toBeVisible({ timeout: 2_000 });
    await expect(page.locator('.app-content[data-backend-ready="true"]')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
}
