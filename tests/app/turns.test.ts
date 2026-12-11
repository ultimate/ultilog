import { describe, expect, it } from "vitest";
import { sampleLogSheets } from "../fixtures/logbook";
import {
  applyTurnAction,
  filteredTurnPortions,
  describeTurns,
  reconcileTurns,
  sheetInterval,
  turnName,
  turnPortions,
  turnSuggestions,
} from "../../app/domain/logbook/turns";
import { emptyTurnState, type TurnAllocation } from "../../app/models/turn";
import type { LogSheet, SheetCrewMember } from "../../app/models/logbook";
import { calculateLogSheetMetrics } from "../../app/domain/logbook/sheet-metrics";
import { validateTurnState } from "../../app/lib/validation/turns";

const at = (day: number, hour = "08:00") =>
  `2026-07-${String(day).padStart(2, "0")}T${hour}:00Z`;
function sheet(day = 12, changes: Partial<LogSheet> = {}): LogSheet {
  return {
    ...structuredClone(sampleLogSheets[0]),
    id: `sheet-${day}`,
    title: `Respocean - Kroatien Tag ${day - 11}`,
    boatId: "boat",
    route: {
      from: "Split",
      to: "Split",
      departed: at(day),
      arrived: at(day, "18:00"),
    },
    crew: [],
    lines: [],
    ...changes,
  };
}
function crew(id: string, from = "", to = ""): SheetCrewMember {
  return {
    id,
    name: id,
    nationality: "",
    role: "",
    embarkationDateTime: from,
    disembarkationDateTime: to,
    embarkationPosition: "",
    disembarkationPosition: "",
  };
}
function changeover(time = "15:35") {
  const base = sheet(12, {
    crew: [
      crew("skipper", at(12), at(12, "18:00")),
      crew("old", at(12), at(12, time)),
      crew("new", at(12, time), at(12, "18:00")),
    ],
  });
  base.lines = [
    {
      ...sampleLogSheets[0].lines[0],
      id: "start",
      time: at(12),
      logNm: 0,
      sailMiles: 0,
      motorMiles: 0,
      engineHours: {},
    },
    {
      ...sampleLogSheets[0].lines[0],
      id: "handover",
      time: at(12, time),
      logNm: 30,
      sailMiles: 30,
      motorMiles: 0,
      engineHours: {},
    },
    {
      ...sampleLogSheets[0].lines[0],
      id: "end",
      time: at(12, "18:00"),
      logNm: 40,
      sailMiles: 10,
      motorMiles: 0,
      engineHours: {},
    },
  ];
  const initial = reconcileTurns([base]);
  const split = applyTurnAction([base], initial, {
    action: "split",
    turnId: initial.turns[0].id,
    at: at(12, time),
  });
  return { base, initial, split };
}

describe("owner-defined turns", () => {
  it("groups consecutive harbor sheets and derives the Respocean title", () => {
    const state = reconcileTurns([sheet(), sheet(13), sheet(14)]);
    expect(state.turns).toHaveLength(1);
    expect(state.turns[0].name).toBe("Respocean - Kroatien");
  });
  it("starts new turns for calendar gaps and boat changes", () => {
    expect(
      reconcileTurns([sheet(), sheet(14), sheet(15, { boatId: "other" })])
        .turns,
    ).toHaveLength(3);
  });
  it("ignores undated sheets but falls back to dated log entries", () => {
    const undated = sheet(12, {
      route: { from: "", to: "", departed: "", arrived: "" },
    });
    expect(sheetInterval(undated)).toBeUndefined();
    expect(reconcileTurns([undated]).turns).toEqual([]);
    undated.lines = [{ ...sampleLogSheets[0].lines[0], time: at(12) }];
    expect(sheetInterval(undated)?.start).toBe(Date.parse(at(12)));
  });
  it("retains identities and manual names when a prior day is inserted", () => {
    let state = reconcileTurns([sheet(13)]);
    const id = state.turns[0].id;
    state = applyTurnAction([sheet(13)], state, {
      action: "rename",
      turnId: id,
      name: "My voyage",
    });
    state = reconcileTurns([sheet(12), sheet(13)], state);
    expect(state.turns[0]).toMatchObject({
      id,
      name: "My voyage",
      nameMode: "manual",
    });
  });
  it("preserves explicit split and merge decisions across sheet and title changes", () => {
    const sheets = [sheet(), sheet(13), sheet(14)];
    let state = reconcileTurns(sheets);
    state = applyTurnAction(sheets, state, {
      action: "split",
      turnId: state.turns[0].id,
      at: at(13),
    });
    expect(reconcileTurns([...sheets, sheet(15)], state).turns).toHaveLength(2);
    state = applyTurnAction(sheets, state, {
      action: "merge",
      turnId: state.turns[0].id,
      nextId: state.turns[1].id,
      name: "Combined",
    });
    expect(reconcileTurns(sheets, state).turns).toHaveLength(1);
    expect(reconcileTurns(sheets, state).turns[0].name).toBe("Combined");
  });
  it("merges across a gap and boat change without splitting on the next save", () => {
    const sheets = [sheet(), sheet(15, { boatId: "other" })];
    let state = reconcileTurns(sheets);
    state = applyTurnAction(sheets, state, {
      action: "merge",
      turnId: state.turns[0].id,
      nextId: state.turns[1].id,
      name: "",
    });
    expect(reconcileTurns(sheets, state).turns).toHaveLength(1);
  });
  it.each(["09:17", "15:35", "17:59"])(
    "splits a shared sheet at %s with correct crew and exact mileage",
    (time) => {
      const { base, split } = changeover(time);
      const parts = turnPortions(base, split);
      expect(parts).toHaveLength(2);
      expect(parts[0].crewIds).toEqual(["skipper", "old"]);
      expect(parts[1].crewIds).toEqual(["skipper", "new"]);
      expect(parts[0].totalMiles).toBe(30);
      expect(parts[1].totalMiles).toBe(10);
      expect(parts.every((part) => part.partial && !part.estimated)).toBe(true);
      expect(
        describeTurns([base], split).filter((turn) =>
          turn.crewIds.includes("skipper"),
        ),
      ).toHaveLength(2);
    },
  );
  it("supports an overnight split and offset timestamps", () => {
    const s = sheet(12, {
      route: {
        from: "",
        to: "",
        departed: at(12, "22:00"),
        arrived: at(13, "05:00"),
      },
    });
    let state = reconcileTurns([s]);
    state = applyTurnAction([s], state, {
      action: "split",
      turnId: state.turns[0].id,
      at: "2026-07-13T02:15:00+02:00",
    });
    expect(state.turns[1].start).toBe("2026-07-13T00:15:00.000Z");
    expect(
      turnPortions(s, state).reduce(
        (sum, part) => sum + part.durationMinutes,
        0,
      ),
    ).toBe(420);
  });
  it("suggests actual changeover times, without splitting automatically or persisting suggestions", () => {
    const { base, initial } = changeover("15:35");
    const suggestions = turnSuggestions([base], initial);
    expect(initial.turns).toHaveLength(1);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].at).toContain("15:35");
    expect(initial).not.toHaveProperty("dismissed");
    expect(reconcileTurns([base], { ...initial, dismissed: [suggestions[0].key] } as typeof initial)).not.toHaveProperty("dismissed");
    expect(turnSuggestions([base], initial)).toEqual(suggestions);
  });
  it("suggests a boundary when one crew member leaves without a replacement", () => {
    const s = sheet(12, {
      crew: [crew("skipper"), crew("old", at(12), at(12, "13:10"))],
    });
    expect(turnSuggestions([s], reconcileTurns([s]))).toMatchObject([
      { at: "2026-07-12T13:10:00.000Z", reasons: ["crew"], leaving: ["old"], joining: [] },
    ]);
  });
  it("marks interpolated mileage and uncertain crew and preserves totals", () => {
    const { base, initial } = changeover();
    base.lines.splice(1, 1);
    base.crew[0].embarkationDateTime = "";
    const split = applyTurnAction([base], initial, {
      action: "split",
      turnId: initial.turns[0].id,
      at: at(12, "12:43"),
    });
    const parts = turnPortions(base, split);
    expect(parts.some((part) => part.estimated)).toBe(true);
    expect(parts.some((part) => part.estimatedCrew)).toBe(true);
    const metrics = calculateLogSheetMetrics(base.lines, base.route);
    for (const key of [
      "totalMiles",
      "sailMiles",
      "motorMiles",
      "motorHours",
      "motionDurationMinutes",
    ] as const)
      expect(parts.reduce((sum, part) => sum + part[key], 0)).toBeCloseTo(
        metrics[key],
      );
  });
  it("allows corrections but rejects totals that create or lose miles", () => {
    const { base, split } = changeover();
    const portions = turnPortions(base, split).map(
      ({
        turnId,
        totalMiles,
        sailMiles,
        motorMiles,
        durationMinutes,
        motionDurationMinutes,
        motorHours,
        crewIds,
      }) => ({
        turnId,
        totalMiles,
        sailMiles,
        motorMiles,
        durationMinutes,
        motionDurationMinutes,
        motorHours,
        crewIds,
      }),
    );
    portions[0].totalMiles = 25;
    portions[1].totalMiles = 15;
    const corrected = applyTurnAction([base], split, {
      action: "correct",
      sheetId: base.id,
      portions,
    });
    expect(turnPortions(base, corrected)[0].totalMiles).toBe(25);
    const edited = { ...base, remarks: "Unrelated" };
    expect(turnPortions(edited, corrected)[0].review).toBe(false);
    edited.lines = base.lines.map((line) => ({
      ...line,
      logNm: (line.logNm ?? 0) + 1,
    }));
    expect(turnPortions(edited, corrected)[0].review).toBe(true);
    portions[0].totalMiles = 90;
    expect(() =>
      applyTurnAction([base], split, {
        action: "correct",
        sheetId: base.id,
        portions,
      }),
    ).toThrow(/preserve/);
  });
  it("expires ongoing status without changing turn definitions", () => {
    const sheets = [sheet()];
    const state = reconcileTurns(sheets);
    const end = Date.parse(at(12, "18:00"));
    expect(describeTurns(sheets, state, end + 86400000)[0].ongoing).toBe(true);
    expect(describeTurns(sheets, state, end + 7 * 86400000)[0].ongoing).toBe(
      false,
    );
    expect(state.turns[0].end).toBeUndefined();
  });
  it("rejects empty splits, non-neighbor merges, malformed imported state", () => {
    const s = sheet();
    const state = reconcileTurns([s]);
    expect(() =>
      applyTurnAction([s], state, {
        action: "split",
        turnId: state.turns[0].id,
        at: at(12),
      }),
    ).toThrow();
    expect(() =>
      validateTurnState({ ...emptyTurnState(), turns: [{ id: "bad" }] }),
    ).toThrow();
    expect(() => validateTurnState(state)).not.toThrow();
  });
});

describe("turn names", () => {
  it.each([
    [
      ["Respocean - Kroatien Tag 1", "Respocean - Kroatien Tag 6"],
      "Respocean - Kroatien",
    ],
    [["Day 1 - Greek Islands", "Day 2 - Greek Islands"], "Greek Islands"],
    [["Ionian week", "Ionian week"], "Ionian week"],
    [["North coast", "South coast"], "coast"],
    [["Day 1", "Day 2"], ""],
    [["2026-07-12", "2026-07-13"], ""],
    [["Unrelated", "Different"], ""],
    [["Voyage", ""], ""],
  ])("derives %j as %s", (titles, expected) =>
    expect(turnName(titles)).toBe(expected),
  );
  it("keeps a deliberately empty name until automatic naming is restored", () => {
    const sheets = [sheet(), sheet(13)];
    let state = reconcileTurns(sheets);
    const turnId = state.turns[0].id;
    state = applyTurnAction(sheets, state, {
      action: "rename",
      turnId,
      name: "",
    });
    expect(reconcileTurns(sheets, state).turns[0].name).toBe("");
    state = applyTurnAction(sheets, state, {
      action: "rename",
      turnId,
      name: "",
      automatic: true,
    });
    expect(state.turns[0].name).toBe("Respocean - Kroatien");
  });
});

it("clips a multi-day sheet using timed mileage before aggregation", () => {
  const s = sheet(12, {
    route: { from: "", to: "", departed: at(12), arrived: at(13, "18:00") },
  });
  s.lines = [
    {
      ...sampleLogSheets[0].lines[0],
      id: "a",
      time: at(12),
      logNm: 0,
      sailMiles: 0,
      motorMiles: 0,
      engineHours: {},
    },
    {
      ...sampleLogSheets[0].lines[0],
      id: "b",
      time: at(13, "00:00"),
      logNm: 30,
      sailMiles: 30,
      motorMiles: 0,
      engineHours: {},
    },
    {
      ...sampleLogSheets[0].lines[0],
      id: "c",
      time: at(13, "18:00"),
      logNm: 40,
      sailMiles: 10,
      motorMiles: 0,
      engineHours: {},
    },
  ];
  const state = reconcileTurns([s]);
  const parts = filteredTurnPortions(s, state, "2026-07-13", "2026-07-13");
  expect(parts[0].totalMiles).toBeCloseTo(10);
  expect(parts[0].durationMinutes).toBe(18 * 60);
});

it("adjusts a boundary without changing turn identities or owner names", () => {
  const { base, split } = changeover();
  let named = applyTurnAction([base], split, {
    action: "rename",
    turnId: split.turns[1].id,
    name: "Second turn",
  });
  named = applyTurnAction([base], named, {
    action: "boundary",
    turnId: split.turns[1].id,
    at: at(12, "16:17"),
  });
  const reconciled = reconcileTurns([base], named);
  expect(reconciled.turns.map((turn) => turn.id)).toEqual(
    split.turns.map((turn) => turn.id),
  );
  expect(reconciled.turns[1]).toMatchObject({
    name: "Second turn",
    start: "2026-07-12T16:17:00.000Z",
  });
});

it("bounds automatically derived names for backup compatibility", () => {
  const title = "Voyage " + "Kroatien ".repeat(60);
  expect(turnName([title])).toHaveLength(195);
  expect(turnName(["a".repeat(201)])).toBe("");
});

it("validates corrections against the owner's motion threshold and flags preference changes", () => {
  const { base, split } = changeover();
  base.lines = base.lines.map((line, index) => ({
    ...line,
    logNm: 0,
    sailMiles: 0,
    motorMiles: 0,
    latitude: 45,
    longitude: 14 + index * 0.001,
  }));
  const threshold = 100;
  const portions = turnPortions(base, split, threshold).map(
    ({
      turnId,
      totalMiles,
      sailMiles,
      motorMiles,
      durationMinutes,
      motionDurationMinutes,
      motorHours,
      crewIds,
    }) => ({
      turnId,
      totalMiles,
      sailMiles,
      motorMiles,
      durationMinutes,
      motionDurationMinutes,
      motorHours,
      crewIds,
    }),
  );
  const state = applyTurnAction(
    [base],
    split,
    { action: "correct", sheetId: base.id, portions },
    threshold,
  );
  expect(
    turnPortions(base, state, threshold).every((part) => !part.review),
  ).toBe(true);
  expect(turnPortions(base, state, 0.001).every((part) => part.review)).toBe(
    true,
  );
});

it("uses the full recorded coverage when overlapping multi-day sheets exist", () => {
  const long = sheet(12, {
    route: { from: "", to: "", departed: at(12), arrived: at(17, "18:00") },
  });
  expect(reconcileTurns([long, sheet(13), sheet(18)]).turns).toHaveLength(1);
});

it("keeps a surviving named turn when its first sheet is deleted", () => {
  const sheets = [sheet(), sheet(13), sheet(14)];
  let state = reconcileTurns(sheets);
  const turnId = state.turns[0].id;
  state = applyTurnAction(sheets, state, {
    action: "rename",
    turnId,
    name: "Keep this name",
  });
  expect(reconcileTurns(sheets.slice(1), state).turns[0]).toMatchObject({
    id: turnId,
    name: "Keep this name",
    nameMode: "manual",
  });
});


it("marks a started turn ongoing even when today's arrival is still ahead",()=>{
 const sheets=[sheet()];const state=reconcileTurns(sheets);
 expect(describeTurns(sheets,state,Date.parse(at(12,"12:00")))[0].ongoing).toBe(true);
 expect(describeTurns(sheets,state,Date.parse(at(12,"07:00")))[0].ongoing).toBe(false);
 expect(describeTurns(sheets,state,Date.parse(at(20)))[0].ongoing).toBe(false);
});
it("only marks the latest started turn ongoing",()=>{
 const sheets=[sheet(),sheet(15)];const state=reconcileTurns(sheets);
 expect(describeTurns(sheets,state,Date.parse(at(15,"12:00"))).map(turn=>turn.ongoing)).toEqual([false,true]);
});
it("lists a turn's sheet portions chronologically regardless of source order",()=>{
 const sheets=[sheet(14),sheet(12),sheet(13)];const state=reconcileTurns(sheets);
 expect(describeTurns(sheets,state)[0].portions.map(portion=>portion.sheetId)).toEqual(["sheet-12","sheet-13","sheet-14"]);
});


describe("split candidate signals", () => {
  it.each([1, 5])("offers replacement of %i crew without auto splitting", (count) => {
    const retained = [crew("a"), crew("b"), crew("c"), crew("d")];
    const sheets = [sheet(12, { crew: [...retained, ...Array.from({length: count}, (_, i) => crew(`old${i}`))] }),
      sheet(13, { crew: [...retained, ...Array.from({length: count}, (_, i) => crew(`new${i}`))] })];
    const state = reconcileTurns(sheets);
    const snapshot = structuredClone(state);
    expect(turnSuggestions(sheets, state)).toMatchObject([{ reasons: ["crew"],
      leaving: Array.from({length: count}, (_, i) => `old${i}`),
      joining: Array.from({length: count}, (_, i) => `new${i}`) }]);
    expect(state).toEqual(snapshot);
    expect(reconcileTurns(sheets, state).turns).toHaveLength(1);
  });
  it("offers lone arrivals and empty-roster transitions", () => {
    const s = sheet(12, { crew: [crew("new", at(12, "14:00"))] });
    expect(turnSuggestions([s])).toMatchObject([{ reasons: ["crew"], leaving: [], joining: ["new"] }]);
    expect(turnSuggestions([sheet(), sheet(13, { crew: [crew("new")] })])).toMatchObject([
      { reasons: ["crew"], leaving: [], joining: ["new"] },
    ]);
  });
  it("keeps a simultaneous handover separate from a later arrival", () => {
    const s = sheet(12, {
      crew: [
        crew("A", "", at(12, "10:00")),
        crew("B", at(12, "10:00")),
        crew("C", at(12, "11:00")),
      ],
    });
    expect(turnSuggestions([s], reconcileTurns([s]))).toMatchObject([
      {
        at: "2026-07-12T10:00:00.000Z",
        reasons: ["crew"],
        leaving: ["A"],
        joining: ["B"],
      },
      {
        at: "2026-07-12T11:00:00.000Z",
        reasons: ["crew"],
        leaving: [],
        joining: ["C"],
      },
    ]);
  });
  it("groups a short handover once while retaining distant departures and arrivals", () => {
    const s = sheet(12, { crew: [crew("old", "", at(12, "10:00")),
      crew("new", at(12, "11:00")), crew("late", at(12, "17:00"))] });
    expect(turnSuggestions([s])).toMatchObject([
      { at: "2026-07-12T11:00:00.000Z", leaving: ["old"], joining: ["new"] },
      { at: "2026-07-12T17:00:00.000Z", leaving: [], joining: ["late"] },
    ]);
    s.crew[1].embarkationDateTime = at(12, "14:00");
    expect(turnSuggestions([s]).map(item => item.at)).toEqual([
      "2026-07-12T10:00:00.000Z", "2026-07-12T14:00:00.000Z", "2026-07-12T17:00:00.000Z",
    ]);
  });
  it("combines crew, boat and gap signals in manually merged turns", () => {
    const sheets = [sheet(12, { crew: [crew("old")] }), sheet(15, { boatId: "other", crew: [crew("new")] })];
    let state = reconcileTurns(sheets);
    expect(turnSuggestions(sheets, state)).toEqual([]);
    state = applyTurnAction(sheets, state, { action: "merge", turnId: state.turns[0].id,
      nextId: state.turns[1].id, name: "Merged" });
    expect(turnSuggestions(sheets, state)).toMatchObject([
      { reasons: ["crew", "boat", "gap"], sheetId: "sheet-15", leaving: ["old"], joining: ["new"] },
    ]);
    expect(reconcileTurns(sheets, state).turns).toHaveLength(1);
  });
  it.each(["boat", "gap"])("offers a merged %s boundary with unchanged crew", (reason) => {
    const sheets = [sheet(), reason === "boat" ? sheet(13, { boatId: "other" }) : sheet(14)];
    let state = reconcileTurns(sheets);
    state = applyTurnAction(sheets, state, { action: "merge", turnId: state.turns[0].id,
      nextId: state.turns[1].id, name: "" });
    expect(turnSuggestions(sheets, state)).toMatchObject([{ reasons: [reason], leaving: [], joining: [] }]);
  });
  it("sorts candidates and combines simultaneous signals deterministically", () => {
    const sheets = [sheet(12, { id: "z", crew: [crew("old", "", at(12, "12:00"))] }),
      sheet(12, { id: "a", crew: [crew("new", at(12, "12:00"))] }),
      sheet(13, { crew: [crew("later", at(13, "14:00"))] })];
    const candidates = turnSuggestions(sheets);
    expect(turnSuggestions([...sheets].reverse())).toEqual(candidates);
    expect(candidates[0]).toMatchObject({ sheetId: "a", leaving: ["old"], joining: ["new"] });
    expect(candidates.map(item => item.at)).toEqual([...candidates.map(item => item.at)].sort());
  });
  it("ignores overlapping roster snapshots and calendar days already covered", () => {
    const long = sheet(12, { route: { from: "", to: "", departed: at(12), arrived: at(17, "18:00") }, crew: [crew("a")] });
    const sheets = [long, sheet(13, { crew: [crew("b")] }), sheet(18, { crew: [crew("a")] })];
    expect(turnSuggestions(sheets)).toEqual([]);
  });
  it("compares effective rosters rather than everyone ever listed on a sheet", () => {
    const sheets = [sheet(12, { crew: [crew("a"), crew("old", "", at(12, "12:00"))] }),
      sheet(13, { crew: [crew("a"), crew("new", at(13, "14:00"))] })];
    expect(turnSuggestions(sheets).map(item => item.at)).toEqual([
      "2026-07-12T12:00:00.000Z", "2026-07-13T14:00:00.000Z",
    ]);
  });
});


it("does not repeat an earlier departure at an empty next sheet", () => {
  const first = sheet(12, {
    route: { from: "", to: "", departed: at(12), arrived: at(12, "14:00") },
    crew: [crew("old", "", at(12, "10:00"))],
  });
  const second = sheet(12, {
    id: "second",
    route: { from: "", to: "", departed: at(12, "14:00"), arrived: at(12, "18:00") },
  });
  expect(turnSuggestions([first, second])).toMatchObject([
    { at: "2026-07-12T10:00:00.000Z", leaving: ["old"], joining: [] },
  ]);
});

it("offers arrivals exactly at the previous sheet's end", () => {
  const sheets = [
    sheet(12, { crew: [crew("A"), crew("B", at(12, "18:00"))] }),
    sheet(12, {
      id: "next",
      route: { from: "", to: "", departed: at(12, "18:00"), arrived: at(12, "20:00") },
      crew: [crew("A"), crew("B", at(12, "18:00"))],
    }),
  ];
  expect(turnSuggestions(sheets)).toMatchObject([
    { at: "2026-07-12T18:00:00.000Z", reasons: ["crew"], leaving: [], joining: ["B"] },
  ]);
});

it("treats zero-duration sheets as inclusive roster snapshots", () => {
  const point = sheet(12, {
    route: { from: "", to: "", departed: at(12), arrived: at(12) },
    crew: [crew("A"), crew("B", at(12))],
  });
  const next = sheet(13, { crew: [crew("A"), crew("B")] });
  expect(turnSuggestions([point, next])).toEqual([]);
  const prior = sheet(11, { crew: [crew("A")] });
  expect(turnSuggestions([prior, point])).toMatchObject([
    { reasons: ["crew"], leaving: [], joining: ["B"] },
  ]);
});

it("uses unrecorded calendar days rather than elapsed hours for gap suggestions", () => {
  const first = sheet(12, {
    route: { from: "", to: "", departed: at(12), arrived: at(12, "23:59") },
  });
  const next = sheet(14, {
    route: { from: "", to: "", departed: at(14, "00:01"), arrived: at(14, "18:00") },
  });
  expect(turnSuggestions([first, next])).toMatchObject([{ reasons: ["gap"] }]);
  expect(turnSuggestions([first, sheet(13)])).toEqual([]);
});

it("excludes an accepted within-sheet split candidate", () => {
  const { base, split } = changeover();
  expect(turnSuggestions([base], split)).toEqual([]);
});


describe("sheet-local crew timestamps", () => {
  const local = (time: string) => `2026-11-17T${time}`;
  function daySheet() {
    return sheet(17, {
      title: "Tag4vomTörn",
      route: { from: "", to: "", departed: local("15:51:00+01:00"), arrived: local("21:51:00+01:00") },
      crew: [crew("jonas", local("15:51"), local("21:51")),
        crew("test2", local("15:51"), local("17:51"))],
    });
  }
  it("never removes an entire-sheet member at another member's event or adjacent boundary", () => {
    const current = daySheet();
    const prior = sheet(16, {
      route: { from: "", to: "", departed: local("14:00:00+01:00"), arrived: local("15:51:00+01:00") },
      crew: [crew("jonas"), crew("test2")],
    });
    expect(turnSuggestions([prior, current])).toMatchObject([
      { at: "2026-11-17T16:51:00.000Z", leaving: ["test2"], joining: [] },
    ]);
  });
  it.each(["2026-11-17T15:51", "2026-11-17T14:51:00Z", "2026-11-17T16:51:00+02:00"])(
    "retains whole-sheet participation for %s across a split", (from) => {
      const current = daySheet();
      current.crew = [crew("jonas", from, local("21:51"))];
      expect(turnSuggestions([current])).toEqual([]);
      const initial = reconcileTurns([current]);
      const state = applyTurnAction([current], initial, { action: "split", turnId: initial.turns[0].id,
        at: "2026-11-17T16:21:00+01:00" });
      expect(turnPortions(current, state).map(part => part.crewIds)).toEqual([["jonas"], ["jonas"]]);
      expect(filteredTurnPortions(current, state, "2026-11-17", "2026-11-17").map(part => part.crewIds))
        .toEqual([["jonas"], ["jonas"]]);
    },
  );
});


it.each(["-04:00", "+05:30", "-03:30"])("interprets legacy crew in sheet offset %s throughout allocations", (offset) => {
  const s = sheet(12, {
    route: { from: "", to: "", departed: `2026-07-12T08:00:00${offset}`, arrived: `2026-07-12T18:00:00${offset}` },
    crew: [crew("continuous", "2026-07-12T08:00", "2026-07-12T18:00"),
      crew("explicit", `2026-07-12T08:00:00${offset}`, `2026-07-12T18:00:00${offset}`)],
  });
  expect(turnSuggestions([s])).toEqual([]);
  const initial = reconcileTurns([s]);
  const state = applyTurnAction([s], initial, { action: "split", turnId: initial.turns[0].id,
    at: `2026-07-12T08:15:00${offset}` });
  for (const portions of [turnPortions(s, state), filteredTurnPortions(s, state, "2026-07-12", "2026-07-12")])
    expect(portions.map(part => part.crewIds)).toEqual([["continuous", "explicit"], ["continuous", "explicit"]]);
});


it("does not compare another boat's overlapping roster on return to an adjacent same-boat sheet", () => {
  const first = sheet(12, { crew: [crew("continuous")] });
  const other = sheet(12, { id: "other", boatId: "other", crew: [crew("elsewhere")],
    route: { from: "", to: "", departed: at(12, "12:00"), arrived: at(12, "20:00") } });
  const next = sheet(12, { id: "next", crew: [crew("continuous")],
    route: { from: "", to: "", departed: at(12, "18:00"), arrived: at(12, "22:00") } });
  expect(turnSuggestions([first, other, next])).toMatchObject([
    { reasons: ["boat"], leaving: [], joining: [] },
    { reasons: ["boat"], leaving: [], joining: [] },
  ]);
});

it("keeps an offset-equivalent whole-sheet member across nested and adjacent records", () => {
  const first = sheet(12, { crew: [crew("continuous", "2026-07-12T10:00:00+02:00", "2026-07-12T20:00:00+02:00")] });
  const nested = sheet(12, { id: "nested", crew: [crew("snapshot")],
    route: { from: "", to: "", departed: at(12, "12:00"), arrived: at(12, "14:00") } });
  const next = sheet(12, { id: "next", crew: [crew("continuous")],
    route: { from: "", to: "", departed: at(12, "18:00"), arrived: at(12, "22:00") } });
  expect(turnSuggestions([first, nested, next])).toEqual([]);
});

it("uses crew IDs rather than names, and merges overlapping assignments for the same ID", () => {
  const s = sheet(12, { crew: [crew("same", "", at(12, "12:00")),
    crew("same", at(12, "11:00")), { ...crew("other", at(12, "14:00")), name: "same" }] });
  expect(turnSuggestions([s])).toMatchObject([
    { at: "2026-07-12T14:00:00.000Z", leaving: [], joining: ["other"] },
  ]);
});


it("uses dated log offset evidence when the route has no explicit zone", () => {
  const s = sheet(12, {
    crew: [crew("arrival", "2026-07-12T12:00", "2026-07-12T20:00")],
    route: { from: "", to: "", departed: "2026-07-12T08:00", arrived: "2026-07-12T18:00" },
    lines: [{ ...sampleLogSheets[0].lines[0], time: "2026-07-12T12:00:00+02:00" }],
  });
  expect(turnSuggestions([s])).toMatchObject([
    { at: "2026-07-12T10:00:00.000Z", joining: ["arrival"], leaving: [] },
  ]);
});


it("prefers the route zone over nearer log wall times for legacy crew", () => {
  const s = sheet(17, {
    route: { from: "", to: "", departed: "2026-11-17T15:51:00+01:00", arrived: "2026-11-17T21:51:00+01:00" },
    lines: [{ ...sampleLogSheets[0].lines[0], time: "2026-11-17T16:00:00Z" }],
    crew: [crew("local", "2026-11-17T16:00", "2026-11-17T21:51"),
      crew("explicit", "2026-11-17T16:00:00Z", "2026-11-17T20:51:00Z")],
  });
  expect(turnSuggestions([s])).toMatchObject([
    { at: "2026-11-17T15:00:00.000Z", leaving: [], joining: ["local"] },
    { at: "2026-11-17T16:00:00.000Z", leaving: [], joining: ["explicit"] },
  ]);
  const initial = reconcileTurns([s]);
  const state = applyTurnAction([s], initial, { action: "split", turnId: initial.turns[0].id,
    at: "2026-11-17T16:30:00+01:00" });
  for (const portions of [turnPortions(s, state), filteredTurnPortions(s, state, "2026-11-17", "2026-11-17")])
    expect(portions.map(part => part.crewIds)).toEqual([["local"], ["local", "explicit"]]);
});

describe("allocation estimate categories", () => {
  function allocation(miles: number, hours: number, moving = false) {
    const s = sheet(12, { crew: [crew("unknown")] });
    const line = { ...sampleLogSheets[0].lines[0], logNm: miles, sailMiles: miles,
      motorMiles: 0, engineHours: { engine: hours }, latitude: 45, longitude: 14 };
    s.lines = moving
      ? [{ ...line, time: at(12), logNm: 0, sailMiles: 0, longitude: 13 }, { ...line, time: at(12, "18:00") }]
      : [{ ...line, time: at(12, "18:00") }];
    const initial = reconcileTurns([s]);
    const state = applyTurnAction([s], initial, { action: "split", turnId: initial.turns[0].id, at: at(12, "13:00") });
    return { s, state };
  }
  it.each<[number, number, boolean, boolean, boolean]>([
    [0, 0, false, false, false],
    [10, 0, false, true, false],
    [0, 2, false, false, true],
    [0, 0, true, false, true],
    [10, 2, false, true, true],
  ])("categorizes miles=%s hours=%s motion=%s", (miles, hours, motion, mileage, duration) => {
    const { s, state } = allocation(miles, hours, motion);
    const parts = turnPortions(s, state);
    expect(parts).toHaveLength(2);
    for (const part of parts) expect(part).toMatchObject({
      estimatedMileage: mileage, estimatedDuration: duration,
      estimated: mileage || duration, estimatedCrew: true,
    });
    expect(parts.reduce((sum, part) => sum + part.totalMiles, 0)).toBe(
      calculateLogSheetMetrics(s.lines, s.route).totalMiles);
    expect(parts.reduce((sum, part) => sum + part.durationMinutes, 0)).toBe(600);
  });
  it("keeps exact recorded boundaries free of numeric estimates", () => {
    const { base, split } = changeover();
    for (const part of turnPortions(base, split)) expect(part).toMatchObject({
      estimatedMileage: false, estimatedDuration: false, estimated: false, estimatedCrew: false,
    });
  });
  it("clears estimates with valid corrections and restores them after source changes", () => {
    const { s, state } = allocation(10, 2);
    const portions = turnPortions(s, state).map(({ turnId, totalMiles, sailMiles, motorMiles,
      durationMinutes, motionDurationMinutes, motorHours, crewIds }) => ({ turnId, totalMiles,
      sailMiles, motorMiles, durationMinutes, motionDurationMinutes, motorHours, crewIds }));
    const corrected = applyTurnAction([s], state, { action: "correct", sheetId: s.id, portions });
    for (const part of turnPortions(s, corrected)) expect(part).toMatchObject({
      estimated: false, estimatedMileage: false, estimatedDuration: false, estimatedCrew: false, review: false,
    });
    s.lines[0].sailMiles = 12;
    for (const part of turnPortions(s, corrected)) expect(part).toMatchObject({
      estimated: true, estimatedMileage: true, estimatedDuration: true, estimatedCrew: true, review: true,
    });
  });
  it.each<[number, number, boolean, boolean]>([[10, 0, true, false], [0, 2, false, true]])(
    "categorizes unweighted fallback totals miles=%s hours=%s", (miles, hours, mileage, duration) => {
      const { s, state } = allocation(miles, hours);
      s.lines[0].time = "";
      for (const part of turnPortions(s, state)) expect(part).toMatchObject({
        estimated: true, estimatedMileage: mileage, estimatedDuration: duration,
      });
    },
  );
  it.each<[number, number, boolean, boolean]>([[10, 0, true, false], [0, 2, false, true], [10, 2, true, true], [0, 0, false, false]])(
    "propagates categories through calendar clipping miles=%s hours=%s", (miles, hours, mileage, duration) => {
      const { s } = allocation(miles, hours);
      s.route.arrived = at(13, "18:00");
      s.lines[0].time = at(13, "18:00");
      const state = reconcileTurns([s]);
      const parts = filteredTurnPortions(s, state, "2026-07-13", "2026-07-13");
      expect(parts).toHaveLength(1);
      expect(parts[0]).toMatchObject({ estimatedMileage: mileage, estimatedDuration: duration,
        estimated: mileage || duration, crewIds: ["unknown"] });
    },
  );
});
