import { expect, test, type Page } from "@playwright/test";
import type { TurnState } from "../../app/models/turn";
import { sampleBoats, sampleLogSheets } from "../fixtures/logbook";
const origin = "http://127.0.0.1:3000";
const headers = {
  Origin: origin,
  "X-Ultilog-Confirm-Replace": "replace-my-entire-logbook",
};
async function seed(page: Page) {
  // Isolate this suite's demo sessions from the other browser tests' IP quota.
  await page.context().setExtraHTTPHeaders({ "X-Real-IP": "192.0.2.243" });
  await page.route(
    /^https:\/\/(?:tile\.openstreetmap\.org|tiles\.openseamap\.org)\//,
    (route) => route.fulfill({ status: 204 }),
  );
  await page.goto("/login");
  const demoLogin = page.waitForResponse(response => response.url().endsWith("/api/demo-login") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Try the demo" }).click();
  const demoResponse = await demoLogin;
  expect(demoResponse.ok(), await demoResponse.text()).toBe(true);
  await expect(page.getByRole("button", { name: "Logout" })).toBeVisible({
    timeout: 30000,
  });
  const existing = await (await page.request.get("/api/logbook")).json();
  expect(
    (
      await page.request.put("/api/logbook/import", {
        headers,
        data: { ...existing, sheets: [] },
      })
    ).ok(),
  ).toBe(true);
  const crew = (id: string, from: string, to: string) => ({
    id,
    name: id,
    nationality: "",
    role: "",
    embarkationDateTime: from,
    disembarkationDateTime: to,
    embarkationPosition: "",
    disembarkationPosition: "",
  });
  const at = (time: string) => `2026-07-12T${time}:00+02:00`;
  const sheet = {
    ...sampleLogSheets[0],
    id: "changeover",
    title: "Respocean - Kroatien",
    boatId: sampleBoats[0].id,
    route: {
      from: "Split",
      to: "Split",
      departed: at("08:00"),
      arrived: at("18:00"),
    },
    crew: [
      crew("Skipper", at("08:00"), at("18:00")),
      crew("Old crew", at("08:00"), at("15:35")),
      crew("New crew", at("15:35"), at("18:00")),
    ],
    lines: [
      {
        ...sampleLogSheets[0].lines[0],
        id: "first",
        time: at("08:00"),
        logNm: 0,
        sailMiles: 0,
        motorMiles: 0,
      },
      {
        ...sampleLogSheets[0].lines[0],
        id: "handover",
        time: at("15:35"),
        logNm: 30,
        sailMiles: 30,
        motorMiles: 0,
      },
      {
        ...sampleLogSheets[0].lines[0],
        id: "last",
        time: at("18:00"),
        logNm: 40,
        sailMiles: 10,
        motorMiles: 0,
      },
    ],
  };
  const response = await page.request.put("/api/logbook/import", {
    headers,
    data: { boats: sampleBoats, crewMembers: sheet.crew, sheets: [sheet] },
  });
  expect(response.ok(), await response.text()).toBe(true);
  await page.goto("/turns");
  await expect(
    page.getByRole("heading", { name: "Turns", exact: true }),
  ).toBeVisible();
}

test("names, splits, filters and merges turns with a shared changeover sheet", async ({
  page,
}) => {
  await seed(page);
  await expect(page.locator(".turn-suggestion")).toHaveCount(0);
  const card = page.locator(".turn-card");
  const sheetsRow = card.locator(".turn-sheets-row");
  await expect(card.locator(".turn-details")).toHaveCount(0);
  await expect(card.locator(".turn-summary .turn-info-group")).toHaveCount(4);
  await expect(card.locator(".turn-summary")).toContainText("3 – Skipper, Old crew, New crew");
  await expect(card.locator(".turn-summary")).toContainText(sampleBoats[0].name);
  await expect(card.locator(".turn-summary")).toContainText("nm");
  await expect(card.locator(".turn-summary")).toContainText(/10h 00m/);
  await expect(card.getByRole("button", { name: "Rename", exact: true })).toHaveCount(0);
  await expect(sheetsRow.getByRole("button", { name: "View logsheets", exact: true })).toHaveText("↗");
  const arrow = sheetsRow.getByRole("button", { name: "Show turn logsheets", exact: true });
  await arrow.focus();
  await arrow.press("Enter");
  await expect(card.locator(".turn-details")).toBeVisible();
  await expect(card.locator(".turn-name-editor")).toHaveCount(0);
  await expect(card.locator(".turn-details dl")).toHaveCount(0);
  await card.locator(".turn-title-button").focus();
  await card.locator(".turn-title-button").press("Enter");
  await expect(card.getByLabel("Turn name", { exact: true })).toBeFocused();
  await expect(card.locator(".turn-details")).toBeVisible();
  await card.getByRole("button", { name: "Cancel change", exact: true }).click();
  const collapse = sheetsRow.getByRole("button", { name: "Hide turn logsheets", exact: true });
  const viewBounds = await sheetsRow.getByRole("button", { name: "View logsheets", exact: true }).boundingBox();
  const arrowBounds = await collapse.boundingBox();
  expect(arrowBounds!.x).toBeGreaterThan(viewBounds!.x + viewBounds!.width);
  await collapse.focus();
  await collapse.press("Space");
  await expect(card.locator(".turn-details")).toHaveCount(0);

  await page.locator(".turn-title-button").click();
  await expect(page.locator(".turn-name-editor h2 .inline-value-editor input")).toBeFocused();
  await expect(page.locator(".turn-details")).toHaveCount(0);
  await expect(page.locator(".turn-editor")).toHaveCount(0);
  await page.getByLabel("Turn name", { exact: true }).fill("Discard this draft");
  await page.getByLabel("Turn name", { exact: true }).press("Escape");
  await expect(page.getByRole("button", { name: "Respocean - Kroatien", exact: true })).toBeVisible();
  await page.locator(".turn-title-button").click();
  await page.getByLabel("Turn name", { exact: true }).fill("My Croatia week");
  await page.locator(".turn-name-editor").getByRole("button", { name: "Approve change", exact: true }).click();
  await expect(page.locator(".turn-name-editor")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "My Croatia week", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Split at date and time", exact: true })
    .click();
  await expect(page.locator(".turn-editor .turn-suggestion")).toHaveCount(1);
  await expect(page.locator(".turn-editor .turn-suggestion")).toContainText("15:35");
  await expect(page.locator(".turn-editor .turn-suggestion")).toContainText("UTC+02:00");
  const splitTable = page.locator(".turn-split-table");
  await expect(splitTable.getByRole("columnheader")).toHaveText(["Selector", "Date & Time", "Sheet", "Reason"]);
  const suggestionRow = splitTable.locator("tbody tr");
  await expect(suggestionRow.getByRole("cell")).toHaveCount(4);
  await expect(suggestionRow.locator("td").last().getByRole("listitem")).toHaveText([
    "Crew joining: New crew", "Crew leaving: Old crew",
  ]);
  await expect(suggestionRow).not.toContainText("Crew change: suggested split");
  const crewChoice = suggestionRow.getByRole("radio");
  await expect(crewChoice).toHaveAccessibleName(/15:35.*UTC\+02:00.*Respocean - Kroatien.*Crew joining: New crew.*Crew leaving: Old crew/);
  await expect(splitTable.getByRole("radio", { name: "Choose another date and time", exact: true })).toHaveCount(0);
  await expect(page.locator("label.turn-custom-split").getByRole("radio")).toBeVisible();
  const desktopViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  const tableScroll = page.locator(".turn-split-table-scroll");
  await expect(tableScroll).toHaveCSS("overflow-x", "auto");
  expect(await tableScroll.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize(desktopViewport);
  await expect(page.locator('input[type="datetime-local"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
  await page.getByRole("radio", { name: /Crew joining: New crew/ }).check();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator('input[type="datetime-local"]')).toHaveValue("2026-07-12T15:35");
  await expect(page.getByRole("button", { name: "Dismiss", exact: true })).toHaveCount(0);
  await page.locator('input[type="datetime-local"]').fill("2026-07-12T15:36");
  await page
    .getByRole("button", { name: "Preview changes", exact: true })
    .last()
    .click();
  await expect(page.locator('.turn-editor [aria-live="polite"] > p')).toHaveCount(2);
  await expect(page.locator('.turn-editor [aria-live="polite"]')).toContainText("15:36");
  await page
    .getByRole("button", { name: "Apply changes", exact: true })
    .click();
  await expect(
    page.locator(".turn-summary").getByText("3 – Skipper, Old crew, New crew", { exact: true }).first(),
  ).toBeVisible();
  const state = await (await page.request.get("/api/logbook/turns")).json();
  expect(state.turns).toHaveLength(2);
  expect(state.turns[1].start).toBe("2026-07-12T13:36:00.000Z");
  await page
    .getByRole("article", { name: "My Croatia week", exact: true })
    .getByRole("button", { name: "View logsheets", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Turns", exact: true }),
  ).toHaveValue(state.turns[0].id);
  await expect(page.getByText(/Partial sheet/).first()).toBeVisible();
  await expect(page.locator("[data-turn-marker]")).toHaveCount(2);
  await expect(page.locator("[data-turn-marker]").first()).toHaveAttribute("data-turn-marker", state.turns[1].id);
  await expect(page.locator("[data-turn-marker]").nth(1)).toHaveAttribute("data-turn-marker", state.turns[0].id);
  const markerHeights = await page.locator("[data-turn-marker]").evaluateAll((markers) => markers.map((marker) => marker.getBoundingClientRect().height));
  expect(markerHeights[0]).toBeGreaterThan(0);
  expect(Math.abs(markerHeights[0] - markerHeights[1])).toBeLessThan(1);
  const markerBounds = await page.locator("[data-turn-marker]").evaluateAll((markers) => markers.map((marker) => {
    const rect = marker.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom };
  }));
  expect(Math.abs(markerBounds[0].bottom - markerBounds[1].top)).toBeLessThan(1);
  const markerLabels = page.locator(".sheet-turn-group-label");
  await expect(markerLabels).toHaveCount(2);
  const labelBounds = await markerLabels.evaluateAll((labels) => labels.map((label) => {
    const rect = label.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom };
  }));
  for (let index = 0; index < 2; index++) {
    expect(Math.abs(labelBounds[index].top - markerBounds[index].top)).toBeLessThan(1);
    expect(Math.abs(labelBounds[index].bottom - markerBounds[index].bottom)).toBeLessThan(1);
  }
  const upwardText = await markerLabels.first().locator("span").evaluate((label) => {
    const style = getComputedStyle(label);
    return { writingMode: style.writingMode, transform: style.transform };
  });
  expect(upwardText.writingMode).toBe("vertical-rl");
  expect(upwardText.transform).toBe("matrix(-1, 0, 0, -1, 0, 0)");
  await page
    .getByRole("link", { name: "Respocean - Kroatien", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Logsheet list", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Turns", exact: true }),
  ).toHaveValue(state.turns[0].id);
  await page.goto("/crew/Skipper");
  await expect(
    page.getByText("Log sheets: 1 · Shared turns: 2", { exact: true }).last(),
  ).toBeVisible();
  const crewTurns = page.locator("article").filter({ has: page.getByRole("heading", { name: "Shared turns", exact: true }) });
  await expect(crewTurns.locator("details")).toHaveCount(2);
  await expect(crewTurns.locator("details[open]")).toHaveCount(0);
  await crewTurns.locator("summary").first().click();
  await expect(crewTurns.locator("details[open]")).toHaveCount(1);
  await expect(crewTurns.locator("details[open]")).toContainText("Respocean - Kroatien");
  await crewTurns.locator("summary").nth(1).click();
  await expect(crewTurns.locator("details[open]")).toHaveCount(2);
  await crewTurns.locator("summary").first().click();
  await expect(crewTurns.locator("details[open]")).toHaveCount(1);
  await page.goto("/turns");
  await page
    .getByRole("button", { name: "Adjust start boundary", exact: true })
    .click();
  await page.locator('input[type="datetime-local"]').fill("2026-07-12T16:17");
  await page
    .getByRole("button", { name: "Preview changes", exact: true })
    .last()
    .click();
  await page
    .getByRole("button", { name: "Apply changes", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get("/api/logbook/turns")).json()).turns[1]
          .start,
    )
    .toBe("2026-07-12T14:17:00.000Z");
  await page
    .getByRole("button", { name: "Correct allocation", exact: true })
    .click();
  await page
    .getByRole("group", { name: "My Croatia week", exact: true })
    .getByRole("checkbox", { name: "New crew", exact: true })
    .uncheck();
  await page
    .getByRole("button", { name: "Preview changes", exact: true })
    .last()
    .click();
  await page
    .getByRole("button", { name: "Apply changes", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get("/api/logbook/turns")).json())
          .corrections.length,
    )
    .toBe(1);
  await page
    .getByRole("article", { name: "My Croatia week", exact: true })
    .getByRole("button", { name: "Merge with next turn", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Preview changes", exact: true })
    .last()
    .click();
  await page
    .getByRole("button", { name: "Apply changes", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get("/api/logbook/turns")).json()).turns
          .length,
    )
    .toBe(1);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "My Croatia week", exact: true }),
  ).toBeVisible();
});

test("unnamed and suggested names survive reload on a mobile viewport", async ({
  page,
}) => {
  await seed(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".turn-title-button").click();
  await page.getByLabel("Turn name", { exact: true }).fill("");
  await page.locator(".turn-name-editor").getByRole("button", { name: "Approve change", exact: true }).click();
  await expect(page.locator(".turn-name-editor")).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Unnamed turn", exact: true }),
  ).toBeVisible();
  await page.locator(".turn-title-button").click();
  await page.getByRole("checkbox", { name: "Use suggested name" }).check();
  await page.locator(".turn-name-editor").getByRole("button", { name: "Approve change", exact: true }).click();
  await expect(page.locator(".turn-name-editor")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Respocean - Kroatien", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("turn cards expand independently, sort sheets, and merge in either direction", async ({
  page,
}) => {
  await seed(page);
  const base = (await (await page.request.get("/api/logbook")).json())
    .sheets[0];
  const voyage = (id: string, title: string, day: number) => ({
    ...base,
    id,
    title,
    crew: [],
    lines: [],
    route: {
      from: "Split",
      to: "Split",
      departed: `2026-07-${day}T08:00:00Z`,
      arrived: `2026-07-${day}T18:00:00Z`,
    },
  });
  const early = voyage("early", "Earlier voyage", 12),
    middle1 = voyage("middle-1", "Middle voyage Day 1", 15),
    middle2 = voyage("middle-2", "Middle voyage Day 2", 16),
    late = voyage("late", "Later voyage", 19);
  const response = await page.request.put("/api/logbook/import", {
    headers,
    data: {
      boats: sampleBoats,
      crewMembers: [],
      sheets: [middle2, early, late, middle1],
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  await page.goto("/logbooks");
  await expect(page.locator(".logbook-sheet-title .table-vessel")).toHaveText([
    "Later voyage",
    "Middle voyage Day 2",
    "Middle voyage Day 1",
    "Earlier voyage",
  ]);
  await page.getByRole("link", { name: "Later voyage", exact: true }).click();
  const marker = page.locator(".sheet-turn-markers .turn-marker");
  await expect(marker).toHaveCount(1);
  await expect(marker.locator("img")).toHaveAttribute(
    "src",
    "/icons/icon_turn.svg",
  );
  expect(
    await marker.evaluate((button) => getComputedStyle(button).borderRadius),
  ).toBe("999px");
  await marker.click();
  await expect(page.locator(".turn-card")).toHaveCount(3);
  await expect(
    page
      .getByRole("article", { name: "Later voyage", exact: true })
      .getByRole("button", { name: "Hide turn logsheets", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");
  await page.goto("/turns");
  const earlier = page.getByRole("article", {
      name: "Earlier voyage",
      exact: true,
    }),
    middle = page.getByRole("article", { name: "Middle voyage", exact: true }),
    later = page.getByRole("article", { name: "Later voyage", exact: true });
  await expect(
    page.getByRole("button", { name: "Merge with next turn", exact: true }),
  ).toHaveCount(3);
  await expect(
    page.getByRole("button", { name: "Merge with previous turn", exact: true }),
  ).toHaveCount(3);
  await expect(
    earlier.getByRole("button", {
      name: "Merge with previous turn",
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    later.getByRole("button", { name: "Merge with next turn", exact: true }),
  ).toBeDisabled();
  await expect(
    middle.getByRole("button", {
      name: "Merge with previous turn",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    middle.getByRole("button", { name: "Merge with next turn", exact: true }),
  ).toBeEnabled();
  await expect(middle.getByRole("button", { name: "Middle voyage", exact: true })).not.toHaveAttribute("aria-expanded");
  await middle
    .getByRole("button", { name: "Show turn logsheets", exact: true })
    .click();
  await expect(middle.locator(".turn-details .turn-sheet-button")).toHaveText([
    "Middle voyage Day 1",
    "Middle voyage Day 2",
  ]);
  await expect(earlier).toBeVisible();
  await expect(later).toBeVisible();
  await earlier
    .getByRole("button", { name: "Show turn logsheets", exact: true })
    .click();
  await middle
    .getByRole("button", { name: "Hide turn logsheets", exact: true })
    .click();
  await expect(middle.locator(".turn-details")).toHaveCount(0);
  await expect(earlier.locator(".turn-details")).toBeVisible();
  await middle
    .getByRole("button", { name: "Merge with previous turn", exact: true })
    .click();
  await page.getByLabel("Turn name", { exact: true }).fill("Combined voyage");
  await page
    .getByRole("button", { name: "Preview changes", exact: true })
    .last()
    .click();
  await page
    .getByRole("button", { name: "Apply changes", exact: true })
    .click();
  await expect(page.locator(".turn-card")).toHaveCount(2);
  const combined = page.getByRole("article", {
    name: "Combined voyage",
    exact: true,
  });
  await combined
    .getByRole("button", { name: "Merge with next turn", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Preview changes", exact: true })
    .last()
    .click();
  await page
    .getByRole("button", { name: "Apply changes", exact: true })
    .click();
  await expect(page.locator(".turn-card")).toHaveCount(1);
  await expect(
    combined.getByRole("button", {
      name: "Merge with previous turn",
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    combined.getByRole("button", { name: "Merge with next turn", exact: true }),
  ).toBeDisabled();
});

test("groups contiguous passages and previews the combined boat and gap boundary", async ({ page }) => {
  test.setTimeout(120_000);
  await seed(page);
  const firstBoat = sampleBoats[0].id;
  const secondBoat = sampleBoats[1].id;
  const voyage = (day: string, title: string, boatId = firstBoat) => ({
    ...sampleLogSheets[0],
    id: `grouping-${title}`,
    boatId,
    title,
    route: {
      from: "Harbor",
      to: title === "Harbor day" ? "Harbor" : "Anchorage",
      departed: `2026-07-${day}T08:00:00+02:00`,
      arrived: `2026-07-${day}T18:00:00+02:00`,
    },
    crew: [],
    lines: [],
  });
  const undated = {
    ...voyage("04", "Undated"),
    dateText: "",
    route: { from: "", to: "", departed: "", arrived: "" },
  };
  const read = async (): Promise<TurnState> => {
    const response = await page.request.get("/api/logbook/turns");
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const load = async (day: string, boat: string) => {
    const response = await page.request.put("/api/logbook/import", {
      headers,
      data: {
        boats: sampleBoats,
        crewMembers: [],
        sheets: [
          voyage("04", "First passage"),
          voyage("05", "Harbor day"),
          voyage("06", "Last passage"),
          voyage(day, "Next passage", boat),
          undated,
        ],
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return read();
  };

  // ../../docs/full-user-journey-test-plan.md#uj-13-01-01
  await test.step("UJ-13-01-01 includes the harbor-only day and leaves undated sheets unassigned", async () => {
    const state = await load("08", secondBoat);
    expect(state.turns.map(turn => turn.start)).toEqual(["2026-07-04T06:00:00.000Z", "2026-07-08T06:00:00.000Z"]);
    await page.reload();
    await expect(page.getByText("Undated sheets are not assigned to a turn.")).toBeVisible();
    const earlier = page.locator(".turn-card").last();
    await earlier.getByRole("button", { name: "Show turn logsheets", exact: true }).click();
    const details = earlier.locator(".turn-details");
    for (const title of ["First passage", "Harbor day", "Last passage"]) {
      await expect(details).toContainText(title);
    }
    await expect(details).not.toContainText("Next passage");
  });

  // ../../docs/full-user-journey-test-plan.md#uj-13-01-02
  await test.step("UJ-13-01-02 starts a new turn for each reason independently", async () => {
    const gapOnly = await load("08", firstBoat);
    expect(gapOnly.turns.map(turn => turn.start)).toEqual(["2026-07-04T06:00:00.000Z", "2026-07-08T06:00:00.000Z"]);
    const boatOnly = await load("07", secondBoat);
    expect(boatOnly.turns.map(turn => turn.start)).toEqual(["2026-07-04T06:00:00.000Z", "2026-07-07T06:00:00.000Z"]);
  });

  const boundary = page.locator(".turn-split-table tbody tr").filter({ hasText: "Next passage" });
  // ../../docs/full-user-journey-test-plan.md#uj-13-01-03
  await test.step("UJ-13-01-03 keeps the merged boundary with both split reasons", async () => {
    const state = await load("08", secondBoat);
    const response = await page.request.put("/api/logbook/turns", {
      headers,
      data: { revision: state.revision, operation: { action: "merge", turnId: state.turns[0].id, nextId: state.turns[1].id, name: "Combined passages" } },
    });
    expect(response.ok(), await response.text()).toBe(true);
    await page.reload();
    await expect(page.locator(".turn-card")).toHaveCount(1);
    await page.getByRole("button", { name: "Split at date and time", exact: true }).click();
    await expect(boundary).toHaveCount(1);
    for (const text of ["08:00", "UTC+02:00", "Boat change", "Gap between logsheets"]) {
      await expect(boundary).toContainText(text);
    }
  });

  // ../../docs/full-user-journey-test-plan.md#uj-13-01-04
  await test.step("UJ-13-01-04 cancels the preview without changing saved state", async () => {
    const merged = await read();
    await boundary.getByRole("radio").check();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator('input[type="datetime-local"]')).toHaveValue("2026-07-08T08:00");
    await page.getByRole("button", { name: "Preview changes", exact: true }).click();
    await expect(page.locator('.turn-editor [aria-live="polite"] > p')).toHaveCount(2);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await read()).toEqual(merged);
  });
});

// ../../docs/full-user-journey-test-plan.md#uj-13-01-05
test("UJ-13-01-05 shows an ongoing turn before arrival and expires it without another save", async ({
  page,
}) => {
  await seed(page);
  await page.clock.install({ time: new Date("2026-07-12T12:00:00Z") });
  await page.reload();
  await expect(page.locator(".turn-ongoing")).toHaveText("Ongoing");
  const state = await (await page.request.get("/api/logbook/turns")).json();
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await expect(page.locator(".turn-dashboard .turn-ongoing")).toHaveText(
    "Ongoing",
  );
  await page.clock.fastForward(8 * 86400000);
  await expect(page.locator(".turn-dashboard .turn-ongoing")).toHaveCount(0);
  expect(
    (await (await page.request.get("/api/logbook/turns")).json()).turns,
  ).toEqual(state.turns);
});

test("split chooser offers crew, boat and gap boundaries with visible timezones", async ({ page }) => {
  await seed(page);
  const book = await (await page.request.get("/api/logbook")).json();
  const first = book.sheets[0];
  const otherBoat = { ...sampleBoats[0], id: "other-boat", name: "Other yacht" };
  const laterSheet = (id: string, day: string) => {
    const departed = `2026-07-${day}T08:00:00+02:00`;
    const arrived = `2026-07-${day}T18:00:00+02:00`;
    return { ...first, id, title: id, revision: undefined, boatId: otherBoat.id,
      route: { from: "Port", to: "Port", departed, arrived }, lines: [],
      crew: [{ ...first.crew[0], embarkationDateTime: departed, disembarkationDateTime: arrived }] };
  };
  const payload = { boats: [...sampleBoats, otherBoat], crewMembers: book.crewMembers,
    sheets: [first, laterSheet("Boat change day", "13"), laterSheet("After gap", "16")] };
  const imported = await page.request.put("/api/logbook/import", { headers, data: payload });
  expect(imported.ok(), await imported.text()).toBe(true);
  let state = await (await page.request.get("/api/logbook/turns")).json();
  expect(state.turns).toHaveLength(3);
  while (state.turns.length > 1) {
    const merged = await page.request.put("/api/logbook/turns", { headers, data: { revision: state.revision,
      operation: { action: "merge", turnId: state.turns[0].id, nextId: state.turns[1].id, name: "Combined" } } });
    expect(merged.ok()).toBe(true);
    state = await merged.json();
  }
  await page.reload();
  const originalState = state;
  await page.getByRole("button", { name: "Split at date and time", exact: true }).click();
  await expect(page.getByRole("radio", { name: /Crew joining:|Crew leaving:/ })).toHaveCount(2);
  const boat = page.getByRole("radio", { name: /Boat change/ });
  const gap = page.getByRole("radio", { name: /Gap between logsheets/ });
  await expect(boat).toHaveCount(1);
  await expect(gap).toHaveCount(1);
  const splitTable = page.locator(".turn-split-table");
  await expect(splitTable.getByRole("columnheader")).toHaveText(["Selector", "Date & Time", "Sheet", "Reason"]);
  for (const row of await splitTable.locator("tbody tr").all()) {
    await expect(row.getByRole("cell")).toHaveCount(4);
    await expect(row.locator("td").last().getByRole("list")).toBeVisible();
    await expect(row).not.toContainText("Crew change: suggested split");
  }
  await expect(splitTable.getByRole("row").filter({ has: boat }).locator("td").last()).toContainText("Boat change");
  await expect(splitTable.getByRole("row").filter({ has: gap }).locator("td").last()).toContainText("Gap between logsheets");
  await expect(page.locator(".turn-suggestion")).toHaveCount(3);
  for (const choice of await page.locator(".turn-suggestion").all()) await expect(choice).toContainText("UTC+02:00");
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
  await gap.check();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator('input[type="datetime-local"]')).toHaveValue("2026-07-16T08:00");
  await page.getByRole("button", { name: "Change selection", exact: true }).click();
  await expect(gap).toBeChecked();
  await boat.check();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.locator('input[type="datetime-local"]')).toHaveValue("2026-07-13T08:00");
  await page.getByRole("button", { name: "Preview changes", exact: true }).click();
  const preview = page.locator('.turn-editor [aria-live="polite"] > p');
  await expect(preview).toHaveCount(2);
  for (const result of await preview.all()) await expect(result).toContainText("UTC+02:00");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await (await page.request.get("/api/logbook/turns")).json()).toEqual(originalState);
});

test.describe("legacy crew sheet timezone", () => {
  test.use({ timezoneId: "UTC" });

  test("legacy crew wall times use the sheet zone without inventing a Jonas changeover", async ({ page }) => {
    await seed(page);
    const crew = (id: string, day: string) => ({
      id,
      name: id,
      nationality: "",
      role: "",
      embarkationDateTime: `2026-11-${day}T15:51`,
      disembarkationDateTime: `2026-11-${day}T21:51`,
      embarkationPosition: "",
      disembarkationPosition: "",
    });
    const sheet = (day: string, title: string) => ({
      ...structuredClone(sampleLogSheets[0]),
      id: `legacy-nov-${day}`,
      title,
      boatId: sampleBoats[0].id,
      route: {
        from: "Port",
        to: "Port",
        departed: `2026-11-${day}T15:51:00+01:00`,
        arrived: `2026-11-${day}T21:51:00+01:00`,
      },
      lines: [],
      crew: day === "16" ? [crew("Jonas", day), crew("Test2", day)] : [crew("Jonas", day)],
    });
    const response = await page.request.put("/api/logbook/import", {
      headers,
      data: {
        boats: sampleBoats,
        crewMembers: [crew("Jonas", "16"), crew("Test2", "16")],
        sheets: [sheet("16", "Tag 3 vom Törn"), sheet("17", "Tag 4 vom Törn")],
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    await page.reload();
    await expect(page.locator(".turn-card")).toHaveCount(1);
    await page.getByRole("button", { name: "Split at date and time", exact: true }).click();
    const suggestion = page.locator(".turn-editor .turn-suggestion");
    await expect(suggestion).toHaveCount(1);
    await expect(suggestion).toContainText("15:51");
    await expect(suggestion).toContainText("UTC+01:00");
    await expect(suggestion).toContainText("Tag 4 vom Törn");
    await expect(suggestion).toContainText("Crew leaving: Test2");
    await expect(suggestion).not.toContainText("Crew joining:");
    await expect(suggestion).not.toContainText("Jonas");
    await expect(suggestion).not.toContainText("16:51");
    await suggestion.getByRole("radio").check();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.locator('input[type="datetime-local"]')).toHaveValue("2026-11-17T15:51");
    await page.getByRole("button", { name: "Preview changes", exact: true }).click();
    const preview = page.locator('.turn-editor [aria-live="polite"] > p');
    await expect(preview).toHaveCount(2);
    for (const portion of await preview.all()) await expect(portion).toContainText("Jonas");

    // The legacy assignment has no zone; editing it must retain the route's +01:00.
    await page.goto("/details/legacy-nov-17");
    await expect(page.getByRole("heading", { name: "Tag 4 vom Törn", exact: true })).toBeVisible();
    await page.getByLabel("Choose date and time: Crew 1 From datetime", { exact: true }).fill("2026-11-17T16:00");
    await expect.poll(async () => {
      const book = await (await page.request.get("/api/logbook")).json();
      return book.sheets.find((sheet: { id: string }) => sheet.id === "legacy-nov-17")
        ?.crew.find((member: { id: string }) => member.id === "Jonas")?.embarkationDateTime;
    }).toBe("2026-11-17T16:00:00+01:00");
  });
});


test("estimated allocation markers stay with their own crew, mileage and duration values", async ({ page }) => {
  await seed(page);
  for (const scenario of [
    { name: "Exact", crew: false, mileage: false, duration: false },
    { name: "Crew only", crew: true, mileage: false, duration: false },
    { name: "Mileage only", crew: false, mileage: true, duration: false },
    { name: "Duration only", crew: false, mileage: false, duration: true },
    { name: "All categories", crew: true, mileage: true, duration: true },
  ]) {
    await test.step(scenario.name, async () => {
      const departed = "2026-11-17T15:51:00+01:00";
      const arrived = "2026-11-17T21:51:00+01:00";
      const member = { ...structuredClone(sampleLogSheets[0].crew[0]), id: "estimate-crew", name: "Test sailor",
        embarkationDateTime: scenario.crew ? "" : departed,
        disembarkationDateTime: scenario.crew ? "" : arrived };
      const sheet = { ...structuredClone(sampleLogSheets[0]), id: "estimated-sheet", title: scenario.name,
        boatId: sampleBoats[0].id, route: { from: "Port", to: "Port", departed, arrived }, crew: [member],
        lines: [
          { ...structuredClone(sampleLogSheets[0].lines[0]), id: "departure", time: departed,
            logNm: 0, sailMiles: 0, motorMiles: 0, engineHours: {} },
          { ...structuredClone(sampleLogSheets[0].lines[0]), id: "arrival", time: arrived,
            logNm: 0, sailMiles: scenario.mileage ? 12 : 0, motorMiles: 0,
            engineHours: scenario.duration ? { "main-engine": 0.5 } : {} },
        ] };
      const imported = await page.request.put("/api/logbook/import", {
        headers, data: { boats: sampleBoats, crewMembers: [member], sheets: [sheet] },
      });
      expect(imported.ok(), await imported.text()).toBe(true);
      const state = await (await page.request.get("/api/logbook/turns")).json();
      const split = await page.request.put("/api/logbook/turns", {
        headers, data: { revision: state.revision,
          operation: { action: "split", turnId: state.turns[0].id, at: "2026-11-17T17:51:00Z" } },
      });
      expect(split.ok(), await split.text()).toBe(true);
      await page.goto("/turns");
      const cards = page.locator(".turn-card");
      await expect(cards).toHaveCount(2);
      for (const card of await cards.all()) {
        await expect(card.locator(".turn-details")).toHaveCount(0);
        await expect(card.locator(":scope > p").filter({ hasText: "Estimated allocation" })).toHaveCount(0);
        for (const [row, estimated] of [["crew", scenario.crew], ["mileage", scenario.mileage], ["duration", scenario.duration]] as const) {
          const markers = card.locator(`.turn-${row}-info dd .turn-estimate-marker`);
          await expect(markers).toHaveCount(estimated ? 1 : 0);
          if (estimated) await expect(markers).toHaveText("Estimated allocation");
        }
        await expect(card.locator(".turn-estimate-marker")).toHaveCount(Number(scenario.crew) + Number(scenario.mileage) + Number(scenario.duration));
        await card.getByRole("button", { name: "Show turn logsheets", exact: true }).click();
        await expect(card.locator(".turn-details small").filter({ hasText: /^Estimated allocation$/ })).toHaveCount(0);
        await expect(card.locator(".turn-details .turn-estimate-marker")).toHaveCount(scenario.mileage ? 1 : 0);
      }
    });
  }
});
