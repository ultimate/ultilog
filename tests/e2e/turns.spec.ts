import { expect, test, type Page } from "@playwright/test";
import { sampleBoats, sampleLogSheets } from "../fixtures/logbook";
const origin = "http://127.0.0.1:3000";
const headers = {
  Origin: origin,
  "X-Ultilog-Confirm-Replace": "replace-my-entire-logbook",
};
async function seed(page: Page) {
  await page.route(
    /^https:\/\/(?:tile\.openstreetmap\.org|tiles\.openseamap\.org)\//,
    (route) => route.fulfill({ status: 204 }),
  );
  await page.goto("/login");
  await page.getByRole("button", { name: "Try the demo" }).click();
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
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await expect(page.locator(".turn-name-editor h2 input")).toBeFocused();
  await expect(page.locator(".turn-editor")).toHaveCount(0);
  await page.getByLabel("Turn name", { exact: true }).fill("Discard this draft");
  await page.getByLabel("Turn name", { exact: true }).press("Escape");
  await expect(page.getByRole("button", { name: "Respocean - Kroatien", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByLabel("Turn name", { exact: true }).fill("My Croatia week");
  await page.locator(".turn-name-editor").getByRole("button", { name: "Save", exact: true }).click();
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
  await expect(page.locator('input[type="datetime-local"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
  await page.getByRole("radio", { name: /Crew change: suggested split/ }).check();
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
    page.getByText("Participating crew: Skipper, Old crew, New crew", { exact: true }),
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
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByLabel("Turn name", { exact: true }).fill("");
  await page.locator(".turn-name-editor").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".turn-name-editor")).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Unnamed turn", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByRole("checkbox", { name: "Use suggested name" }).check();
  await page.locator(".turn-name-editor").getByRole("button", { name: "Save", exact: true }).click();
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
      .locator(".turn-title-button"),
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
  const rename = middle.getByRole("button", { name: "Rename", exact: true });
  expect(
    await rename.evaluate((button) => getComputedStyle(button).borderRadius),
  ).toBe("999px");
  await middle
    .getByRole("button", { name: "Middle voyage", exact: true })
    .click();
  await expect(middle.locator(".turn-details .turn-sheet-button")).toHaveText([
    "Middle voyage Day 1",
    "Middle voyage Day 2",
  ]);
  await expect(earlier).toBeVisible();
  await expect(later).toBeVisible();
  await earlier
    .getByRole("button", { name: "Earlier voyage", exact: true })
    .click();
  await middle
    .getByRole("button", { name: "Middle voyage", exact: true })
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

test("shows an ongoing turn before arrival and expires it without another save", async ({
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
  await expect(page.getByRole("radio", { name: /Crew change: suggested split/ })).toHaveCount(2);
  const boat = page.getByRole("radio", { name: /Boat change/ });
  const gap = page.getByRole("radio", { name: /Gap between logsheets/ });
  await expect(boat).toHaveCount(1);
  await expect(gap).toHaveCount(1);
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
