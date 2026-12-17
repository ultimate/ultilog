import { decryptCrewField, encryptCrewField, parseCrewEncryptionEnvelope } from "../../../../app/lib/crypto/crew-encryption";
import { courseSourcesFor } from "../../../../app/models/course-field-sources";
import { canAccessRegisteredShares } from "../../../../app/lib/registered-share-access";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { calculateLogSheetMetrics } from "../../../../app/domain/logbook/sheet-metrics";
import { calculateLogbookStatistics } from "../../../../app/domain/logbook/logbook-statistics";
import { calculateLicenseProgress } from "../../../../app/domain/compliance/license-progress";
import type { Requirement } from "../../../../app/domain/compliance/catalog";
import type { LogbookDatabase } from "../../../../app/lib/db/logbook-database";
import { defaultDeviationTable, type LogLine, type LogSheet } from "../../../../app/models/logbook";
import { sampleLogSheets } from "../../../fixtures/logbook";

export type ContractDatabase = LogbookDatabase & { close?: () => Promise<void> };
export type ContractHarness = {
  create(): Promise<{ database: ContractDatabase; cleanup(): Promise<void> }>;
  installMetricFailure(database: ContractDatabase): Promise<void>;
};

export function logbookDatabaseContract(name: string, harness: ContractHarness) {
  describe(`${name} logbook database contract`, () => {
    async function setup() {
      const resource = await harness.create();
      const owner = `owner-${randomUUID()}`;
      const other = `other-${randomUUID()}`;
      await resource.database.migrate();
      const p = (index: number) => resource.database.placeholder(index);
      await resource.database.query(
        `insert into users (id, name, email, password_hash) values (${p(1)}, ${p(2)}, ${p(3)}, ${p(4)}), (${p(5)}, ${p(6)}, ${p(7)}, ${p(8)})`,
        [owner, "Contract owner", `${owner}@example.test`, "", other, "Other owner", `${other}@example.test`, ""],
      );
      const database = resource.database.forUser(owner);
      const boat = await database.upsertBoat({ id: "boat", name: "Contract boat", type: "sail", registration: "", flagState: "", homePort: "", owner: "", dimensions: "", logfactor: 1, deviationTable: defaultDeviationTable() });
      return { ...resource, database, owner, other, boat: boat! };
    }

    it("persists owner-defined turns, rejects stale revisions and isolates accounts", async () => {
      const context = await setup();
      try {
        const db = context.database;
        const first = sheet([]);
        first.route = {from:"",to:"",departed:"2026-07-12T08:00:00Z",arrived:"2026-07-12T18:00:00Z"};
        await db.upsertLogSheet(first);
        const initial = (await db.readLogbook()).turnState!;
        expect(initial.turns).toHaveLength(1);
        const split = await db.mutateTurns(initial.revision,{action:"split",turnId:initial.turns[0].id,at:"2026-07-12T15:35:00Z"});
        expect(split.turns).toHaveLength(2);
        await expect(db.mutateTurns(initial.revision,{action:"rename",turnId:initial.turns[0].id,name:"Stale"})).rejects.toMatchObject({code:"revision_conflict"});
        const named = await db.mutateTurns(split.revision,{action:"rename",turnId:split.turns[1].id,name:"Second week"});
        const saved = (await db.readLogbook()).sheets[0];
        await db.upsertLogSheet({...saved,title:"Updated daily title"});
        expect((await db.readLogbook()).turnState!.turns[1]).toMatchObject({id:named.turns[1].id,name:"Second week",nameMode:"manual"});
        const other = await db.forUser(context.other).readLogbook();
        expect(other.turnState!.turns).toEqual([]);
        await expect(db.mutateTurns(other.turnState!.revision,{action:"rename",turnId:named.turns[1].id,name:"Forbidden"})).rejects.toThrow();
        const original = await db.forUser(context.owner).readLogbook();
        await db.writeLogbook(original);
        expect((await db.readLogbook()).turnState!.turns).toEqual(original.turnState!.turns);
        expect((await db.readLogbook()).turnState!.splits).toEqual(original.turnState!.splits);
      } finally { await context.cleanup(); }
    });

    it("discards legacy suggestion dismissals while retaining owner turns", async () => {
      const context = await setup();
      try {
        const db = context.database;
        await db.upsertLogSheet({ ...sheet([]), route: { from: "", to: "", departed: "2026-07-12T08:00:00+02:00", arrived: "2026-07-12T18:00:00+02:00" } });
        const initial = (await db.readLogbook()).turnState!;
        const named = await db.mutateTurns(initial.revision, { action: "rename", turnId: initial.turns[0].id, name: "My turn" });
        await db.query(`update logbook_turn_state set data = ${db.placeholder(1)} where owner_id = ${db.placeholder(2)}`, [JSON.stringify({ ...named, dismissed: ["obsolete suggestion"] }), context.owner]);
        const cleaned = (await db.readLogbook()).turnState!;
        expect(cleaned).not.toHaveProperty("dismissed");
        expect(cleaned.turns).toEqual(named.turns);
        expect(cleaned.revision).toBe(named.revision + 1);
        const stored = await db.query<{data: string}>(`select data from logbook_turn_state where owner_id = ${db.placeholder(1)}`, [context.owner]);
        expect(JSON.parse(stored.rows[0].data)).not.toHaveProperty("dismissed");
        await db.writeLogbook({ ...(await db.readLogbook()), turnState: { ...cleaned, dismissed: ["legacy import"] } as typeof cleaned });
        expect((await db.readLogbook()).turnState).not.toHaveProperty("dismissed");
      } finally { await context.cleanup(); }
    });

    it("reconciles line date changes atomically and removes empty turns", async () => {
      const context = await setup();
      try {
        const db = context.database;
        const first = {...sheet([]),route:{from:"",to:"",departed:"",arrived:""}};
        await db.upsertLogSheet(first);
        expect((await db.readLogbook()).turnState!.turns).toEqual([]);
        const line = await db.createLogLine(first.id,{...sampleLogSheets[0].lines[0],id:randomUUID(),time:"2026-07-12T09:17:00Z"});
        expect((await db.readLogbook()).turnState!.turns).toHaveLength(1);
        await db.deleteLogLine(first.id,line!.id,line!.revision!);
        expect((await db.readLogbook()).turnState!.turns).toEqual([]);
      } finally { await context.cleanup(); }
    });

    it("backfills every legacy line conservatively and requires non-null source maps", async () => {
      const context = await setup();
      try {
        const db = context.database;
        const line = { ...sampleLogSheets[0].lines[0], compassCourse: 0, deviation: null, magneticCourse: null };
        await db.upsertLogSheet({ ...sheet([line]), source: "scanner" });
        const before = (await db.readLogbook()).sheets[0].lines[0];
        await db.query("alter table log_lines drop column course_field_sources");
        const p = (index: number) => db.placeholder(index);
        await db.query(`delete from schema_migrations where id = ${p(1)}`, ["057_log_line_course_sources"]);
        await db.migrate();
        const migrated = (await db.readLogbook()).sheets[0].lines[0];
        expect(migrated).toEqual({ ...before, courseFieldSources: courseSourcesFor(before) });
        expect(migrated.courseFieldSources).toMatchObject({ compassCourse: "input", deviation: "calculated", magneticCourse: "calculated" });
        await expect(db.query("update log_lines set course_field_sources = null")).rejects.toThrow();
        await db.migrate();
        expect((await db.readLogbook()).sheets[0].lines[0]).toEqual(migrated);
      } finally { await context.cleanup(); }
    });

    it("round-trips all sources through focused writes and aggregate reads", async () => {
      const context = await setup();
      try {
        const db = context.database;
        const line = { ...sampleLogSheets[0].lines[0], id: "sources", courseFieldSources: { ...sampleLogSheets[0].lines[0].courseFieldSources, deviation: "scanned" as const, magneticCourse: "calculated" as const } };
        await db.upsertLogSheet(sheet([line]));
        let stored = (await db.readLogbook()).sheets[0].lines[0];
        expect(stored.courseFieldSources).toEqual(line.courseFieldSources);
        const saved = await db.updateLogLine("sheet", stored.id, { ...stored, compassCourse: 123 });
        expect(saved?.courseFieldSources).toEqual(line.courseFieldSources);
        stored = (await db.readLogbook()).sheets[0].lines[0];
        expect(stored.courseFieldSources).toEqual(line.courseFieldSources);
      } finally { await context.cleanup(); }
    });

    it("migrates legacy boat types to lowercase and preserves boat data", async () => {
      const context = await setup();
      try {
        const db = context.database;
        await db.upsertBoat({ ...context.boat, id: "motor", name: "Motorboat", type: "motor", archived: true });
        const p = (index: number) => db.placeholder(index);
        await db.query(`update boats set type = ${p(1)} where name = ${p(2)}`, ["Sail", context.boat.name]);
        await db.query(`update boats set type = ${p(1)} where name = ${p(2)}`, ["Motor", "Motorboat"]);
        await db.query(`delete from schema_migrations where id = ${p(1)}`, ["056_lowercase_boat_types"]);
        await db.migrate();
        const boats = (await db.readLogbook()).boats;
        expect(boats.find(boat => boat.id === "boat")).toMatchObject({ type: "sail", name: context.boat.name });
        expect(boats.find(boat => boat.id === "motor")).toMatchObject({ type: "motor", name: "Motorboat", archived: true });
        await db.migrate();
        expect((await db.readLogbook()).boats).toEqual(boats);
      } finally { await context.cleanup(); }
    });

    it("migrates named positions into remarks and removes obsolete warning targets without losing line data", async () => {
      const context = await setup();
      try {
        const db = context.database;
        const lines = sampleLogSheets[0].lines.slice(0, 3).map((line, i) => ({ ...line, id: `legacy-${i}`, remarks: i === 2 ? "Existing remark\nHarbor" : "Existing remark" }));
        await db.upsertLogSheet(sheet(lines));
        const before = (await db.readLogbook()).sheets[0];
        const hours = (await db.query("select * from log_line_engine_hours order by line_sort_order, engine_id")).rows;
        await db.query("alter table log_lines add column position_name text not null default ''");
        const p = (index: number) => db.placeholder(index);
        await db.query(`update log_lines set position_name = ${p(1)} where id <> ${p(2)}`, ["Harbor", "legacy-1"]);
        await db.query(`update log_sheets set scanner_warnings = ${p(1)}`, [JSON.stringify([
          { id: "obsolete", code: "missingFields", row: 1, fields: ["position"] },
          { id: "mixed", code: "missingFields", row: 2, fields: ["position", "logNm"], acknowledgedAt: "2026-10-31T12:00:00Z" },
          { id: "coordinates", code: "missingFields", row: 3, fields: ["latitude"] },
        ])]);
        await db.query(`delete from schema_migrations where id = ${p(1)}`, ["055_remove_log_line_position"]);
        // Fail after the backfill and DROP COLUMN to prove the entire migration rolls back.
        const postgres = p(1) === "$1";
        if (postgres) {
          await db.query("create function contract_fail_position_migration() returns trigger language plpgsql as $$ begin if new.id = '055_remove_log_line_position' then raise exception 'position migration failure'; end if; return new; end $$");
          await db.query("create trigger contract_fail_position_migration before insert on schema_migrations for each row execute function contract_fail_position_migration()");
        } else {
          await db.query("create trigger contract_fail_position_migration before insert on schema_migrations when new.id = '055_remove_log_line_position' begin select raise(abort, 'position migration failure'); end");
        }
        await expect(db.migrate()).rejects.toThrow("position migration failure");
        expect((await db.query<{ position_name: string; remarks: string }>("select position_name, remarks from log_lines order by sort_order")).rows).toEqual([
          { position_name: "Harbor", remarks: "Existing remark" },
          { position_name: "", remarks: "Existing remark" },
          { position_name: "Harbor", remarks: "Existing remark\nHarbor" },
        ]);
        const warningRows = (await db.query<{ scanner_warnings: string }>("select scanner_warnings from log_sheets")).rows;
        expect(JSON.stringify(warningRows)).toContain("position");
        await db.query(postgres ? "drop trigger contract_fail_position_migration on schema_migrations" : "drop trigger contract_fail_position_migration");
        if (postgres) await db.query("drop function contract_fail_position_migration()");
        await db.migrate();
        const after = (await db.readLogbook()).sheets[0];
        expect(after.lines.map(line => line.remarks)).toEqual(["Existing remark\nHarbor", "Existing remark", "Existing remark\nHarbor"]);
        expect(after.lines.map(({ remarks: _remarks, ...line }) => line)).toEqual(before.lines.map(({ remarks: _remarks, ...line }) => line));
        expect(after.lines[0]).not.toHaveProperty("position");
        expect((await db.query("select * from log_line_engine_hours order by line_sort_order, engine_id")).rows).toEqual(hours);
        expect(after.scannerWarnings).toEqual([
          { id: "mixed", code: "missingFields", row: 2, fields: ["logNm"], acknowledgedAt: "2026-10-31T12:00:00Z" },
          { id: "coordinates", code: "missingFields", row: 3, fields: ["latitude"] },
        ]);
        await expect(db.query("select position_name from log_lines")).rejects.toThrow();
        await db.migrate();
        expect((await db.readLogbook()).sheets[0].lines).toEqual(after.lines);
      } finally { await context.cleanup(); }
    });

    it("reorders engines without changing identities, metadata or logged hours", async () => {
      const context = await setup();
      try {
        const db = context.database;
        const engines = ["a", "b", "c"].map(id => ({ id, name: `Engine ${id}`, label: id, role: "propulsion" as const, manufacturer: "Yard", model: id, serialNumber: `serial-${id}` }));
        let boat = (await db.upsertBoat({ ...context.boat, engines, dimensions: "Length: 10m\nBeam: 3m" }))!;
        await db.upsertLogSheet(sheet([{ ...sampleLogSheets[0].lines[0], engineHours: { a: 1, b: 2 } }]));
        const beforeSheet = (await db.readLogbook()).sheets[0];
        for (const order of [[1, 0, 2], [2, 1, 0], [2, 1, 0]]) {
          boat = (await db.upsertBoat({ ...boat, engines: order.map(index => engines[index]) }))!;
          expect(boat.engines).toEqual(order.map(index => expect.objectContaining(engines[index])));
          expect(boat.dimensions).toBe("Length: 10m\nBeam: 3m");
          expect((await db.readLogbook()).sheets[0]).toEqual(beforeSheet);
        }
        const added = { ...engines[0], id: "d", name: "New engine" };
        boat = (await db.upsertBoat({ ...boat, engines: [added, engines[1]] }))!;
        expect(boat.engines?.map(engine => engine.id)).toEqual(["d", "b", "a"]);
        expect(boat.engines?.[2]).toMatchObject({ ...engines[0], archived: true });
        expect((await db.readLogbook()).sheets[0]).toEqual(beforeSheet);
        // Re-saving includes the automatically retained engine and must remain valid.
        await expect(db.upsertBoat(boat)).resolves.toBeDefined();
      } finally { await context.cleanup(); }
    });

    it("places multiple retained engines behind newly configured engines without position collisions", async () => {
      const context = await setup();
      try {
        const db = context.database;
        const engines = ["a", "b", "c"].map(id => ({ id, name: id, label: id, role: "propulsion" as const }));
        const boat = (await db.upsertBoat({ ...context.boat, engines }))!;
        await db.upsertLogSheet(sheet([{ ...sampleLogSheets[0].lines[0], engineHours: { a: 1, b: 2, c: 3 } }]));
        const replacements = engines.map(engine => ({ ...engine, id: `new-${engine.id}` }));
        const updated = (await db.upsertBoat({ ...boat, engines: replacements }))!;
        expect(updated.engines?.map(engine => engine.id)).toEqual(["new-a", "new-b", "new-c", "a", "b", "c"]);
        expect(updated.engines?.slice(3).every(engine => engine.archived)).toBe(true);
      } finally { await context.cleanup(); }
    });

    it("rolls back boat metadata, revision and temporary engine positions on sync failure", async () => {
      const context = await setup();
      try {
        const db = context.database;
        const engines = ["a", "b"].map(id => ({ id, name: id, label: id, role: "propulsion" as const }));
        const boat = (await db.upsertBoat({ ...context.boat, engines }))!;
        const before = await db.readLogbook();
        // The role constraint fails after positions have been vacated and the
        // first reordered engine has been written, exercising transaction rollback.
        await expect(db.upsertBoat({ ...boat, name: "Must roll back", engines: [engines[1], { ...engines[0], role: "invalid" as typeof engines[0]["role"] }] })).rejects.toThrow();
        expect(await db.readLogbook()).toEqual(before);
        const rows = await db.query<{ sort_order: number }>(`select sort_order from engines where boat_id = ${db.placeholder(1)} order by sort_order`, [`${context.owner}:boat`]);
        expect(rows.rows.map(row => row.sort_order)).toEqual([0, 1]);
        await expect(db.upsertBoat({ ...boat, engines: [...engines].reverse() })).resolves.toBeDefined();
      } finally { await context.cleanup(); }
    });

    it("updates only sheet metadata atomically and preserves timestamps", async () => {
      const context = await setup();
      try {
        const source = sampleLogSheets[0];
        await context.database.upsertLogSheet(sheet(source.lines.slice(0, 2)));
        const before = (await context.database.readLogbook()).sheets[0];
        await new Promise(resolve => setTimeout(resolve, 5));
        const updated = await context.database.upsertLogSheet({ ...before, title: "Changed", lines: [{ ...before.lines[0], remarks: "ignored aggregate line edit" }] });
        expect(updated).toMatchObject({ title: "Changed", revision: before.revision! + 1, createdAt: before.createdAt });
        expect(new Date(updated!.updatedAt!).getTime()).toBeGreaterThan(new Date(before.updatedAt!).getTime());
        expect(updated!.lines).toEqual(before.lines);
      } finally { await context.cleanup(); }
    });

    // ../../../../docs/full-user-journey-test-plan.md#uj-15-11
    it("UJ-15-11 reads and rewrites a double-encrypted crew name with one stored layer", async () => {
      const context = await setup();
      const member = { id: "legacy-member", name: "Legacy crew", nationality: "", role: "Crew",
        embarkationDateTime: "", embarkationPosition: "", disembarkationDateTime: "", disembarkationPosition: "" };
      try {
        const db = context.database;
        await db.upsertCrewMember(member);
        await db.upsertLogSheet({ ...sheet([]), crew: [member] });
        const storedId = `${context.owner}:${member.id}`;
        const encrypt = (value: string) => encryptCrewField(context.owner, storedId, "name", value);
        // ../../../../docs/full-user-journey-test-plan.md#uj-15-11-01
        const legacy = encrypt(encrypt(member.name));
        await db.query(`update crew_members set name = ${db.placeholder(1)} where id = ${db.placeholder(2)}`, [legacy, storedId]);
        const opened = (await db.readLogbook()).sheets[0].crew[0];
        expect(opened).toMatchObject({ id: member.id, name: member.name });
        // ../../../../docs/full-user-journey-test-plan.md#uj-15-11-02
        const profile = (await db.readLogbook()).crewMembers.find(candidate => candidate.id === member.id);
        if (!profile) throw new Error("Legacy crew profile missing after read");
        await db.upsertCrewMember({ ...profile, nationality: "Swiss" });
        expect((await db.readLogbook()).sheets[0].crew[0]).toMatchObject({ id: member.id, name: member.name, nationality: "Swiss" });
        const { rows: [{ name: stored }] } = await db.query<{ name: string }>(`select name from crew_members where id = ${db.placeholder(1)}`, [storedId]);
        expect(decryptCrewField(context.owner, storedId, "name", stored)).toBe(member.name);
        // AES-GCM preserves payload length, so a second serialized envelope would be longer.
        expect(Buffer.from(parseCrewEncryptionEnvelope(stored).ct, "base64").length).toBe(Buffer.byteLength(member.name));
      } finally { await context.cleanup(); }
    });

    // ../../../../docs/full-user-journey-test-plan.md#uj-15-03-02
    it("UJ-15-03-02 replaces and removes crew assignments without retaining old rows or affecting another owner", async () => {
      const context = await setup();
      const member = (id: string) => ({ id, name: id, nationality: "", role: "Crew", embarkationDateTime: "", embarkationPosition: "", disembarkationDateTime: "", disembarkationPosition: "" });
      try {
        const db = context.database;
        const first = member("first"), second = member("second"), third = member("third");
        for (const crew of [first, second, third]) await db.upsertCrewMember(crew);
        const created = (await db.upsertLogSheet({ ...sheet([]), crew: [first, second] }))!;

        db.forUser(context.other);
        await db.upsertBoat({ ...context.boat, revision: undefined });
        await db.upsertCrewMember(first);
        await db.upsertLogSheet({ ...sheet([]), crew: [first] });
        const otherAssignments = (await db.readLogbook()).sheets[0].crew;

        db.forUser(context.owner);
        const replaced = (await db.upsertLogSheet({ ...created, crew: [third, first] }))!;
        expect((await db.readLogbook()).sheets[0].crew.map(crew => crew.id)).toEqual(["third", "first"]);
        expect((await db.forUser(context.other).readLogbook()).sheets[0].crew).toEqual(otherAssignments);

        db.forUser(context.owner);
        const empty = (await db.upsertLogSheet({ ...replaced, crew: [] }))!;
        expect(empty.crew).toEqual([]);
        expect((await db.readLogbook()).sheets[0].crew).toEqual([]);
        expect((await db.readLogbook()).crewMembers.map(crew => crew.id)).toEqual(expect.arrayContaining(["first", "second", "third"]));
        expect((await db.forUser(context.other).readLogbook()).sheets[0].crew).toEqual(otherAssignments);
      } finally { await context.cleanup(); }
    });

    it("creates, updates, reorders, and deletes lines while recalculating metrics", async () => {
      const context = await setup();
      try {
        const lines = sampleLogSheets[0].lines.slice(0, 2).map(line => ({ ...line, motorHours: 0, engineHours: undefined }));
        await context.database.upsertLogSheet(sheet(lines));
        const created = await context.database.createLogLine("sheet", { ...sampleLogSheets[0].lines[2], id: "new-line", motorMiles: 8, sailMiles: 4 });
        expect((await context.database.readLogbook()).sheets[0].lines.map(line => line.id)).toEqual([lines[0].id, lines[1].id, "new-line"]);
        const updated = await context.database.updateLogLine("sheet", "new-line", { ...created!, remarks: "updated", motorMiles: 9 });
        await expect(context.database.updateLogLine("sheet", "new-line", { ...created!, remarks: "stale overwrite" })).rejects.toMatchObject({ code: "revision_conflict" });
        await context.database.reorderLogLines("sheet", ["new-line", lines[1].id, lines[0].id]);
        await expect(context.database.deleteLogLine("sheet", "new-line", created!.revision!)).rejects.toMatchObject({ code: "revision_conflict" });
        await context.database.deleteLogLine("sheet", "new-line", updated!.revision!);
        const persisted = (await context.database.readLogbook()).sheets[0];
        expect(persisted.lines.map(line => line.id)).toEqual([lines[1].id, lines[0].id]);
        // Deleting the first row leaves stored positions 1 and 2. Moving a
        // timestamp across days must still be able to reorder these rows.
        const moved = await context.database.updateLogLine("sheet", lines[0].id, { ...persisted.lines[1], time: "2026-10-13T10:20:00+02:00" });
        expect(moved?.time).toBe("2026-10-13T10:20:00+02:00");
        expect(await context.database.reorderLogLines("sheet", [lines[1].id, lines[0].id])).toEqual([lines[1].id, lines[0].id]);
        expect((await context.database.readLogbook()).sheets[0].lines.map(line => line.id)).toEqual([lines[1].id, lines[0].id]);
        const calculated = calculateLogSheetMetrics(persisted.lines, persisted.route);
        expect(persisted.metrics).toMatchObject({ motorMiles: calculated.motorMiles, sailMiles: calculated.sailMiles, totalMiles: calculated.totalMiles, motorHours: calculated.motorHours, motionDurationMinutes: calculated.motionDurationMinutes });
      } finally { await context.cleanup(); }
    });

    it("makes conditional sheet updates atomic and rejects stale revisions", async () => {
      const context = await setup();
      try {
        await context.database.upsertLogSheet(sheet([]));
        const current = (await context.database.readLogbook()).sheets[0];
        const results = await Promise.allSettled([
          context.database.upsertLogSheet({ ...current, title: "first" }),
          context.database.upsertLogSheet({ ...current, title: "second" }),
        ]);
        expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
        expect(results.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "revision_conflict" } });
      } finally { await context.cleanup(); }
    });

    it("returns indistinguishable not-found results for missing and cross-owner IDs", async () => {
      const context = await setup();
      try {
        await context.database.upsertLogSheet(sheet([]));
        const foreign = context.database.forUser(context.other);
        await expect(foreign.deleteLogSheet("sheet", 1)).resolves.toBeUndefined();
        await expect(foreign.deleteLogSheet("missing", 1)).resolves.toBeUndefined();
        await expect(foreign.updateLogLine("sheet", "missing", sampleLogSheets[0].lines[0])).resolves.toBeUndefined();
      } finally { await context.cleanup(); }
    });

    it.each(["private", "registered", "public"] as const)("shares and copies %s sheet remarks independently of public master data", async privacy => {
      const context = await setup();
      try {
        const db = context.database.forUser(context.other);
        await db.upsertBoat({ ...context.boat, id: "source-boat", revision: undefined });
        await db.upsertLogSheet({ ...sheet([sampleLogSheets[0].lines[0]]), boatId: "source-boat", remarks: "Whole-sheet note",
          share: { masterData: "public", remarks: privacy, logLines: "public", technicalLog: "public", picture: "private", metrics: "private", skipper: "private", crew: "private" } });
        for (const authenticated of [false, true]) {
          const expected = privacy === "public" || (privacy === "registered" && authenticated) ? "Whole-sheet note" : undefined;
          const shared = await db.readSharedSheet("sheet", authenticated, context.other);
          expect(shared?.sheet.remarks).toBe(expected);
          expect(shared?.sheet.lines[0].remarks).toBe(sampleLogSheets[0].lines[0].remarks);
          expect(shared?.capability.canCopy).toBe(true);
          const collection = await db.readSharedSheets(context.other, authenticated);
          expect(collection?.sheets[0].sheet.remarks).toBe(expected);
        }
        db.forUser(context.owner);
        const copy = await db.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat" });
        expect(copy?.remarks).toBe(privacy === "private" ? "" : "Whole-sheet note");
        await db.query(`insert into user_groups (user_id, name) values (${db.placeholder(1)}, 'demo')`, [context.owner]);
        const demoCopy = await db.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat", allowDuplicate: true });
        expect(demoCopy?.remarks).toBe(privacy === "public" ? "Whole-sheet note" : "");
      } finally { await context.cleanup(); }
    });

    it("migrates legacy remarks audiences and caps every section without broadening master data", async () => {
      const context = await setup();
      try {
        const db = context.database;
        const levels = ["private", "registered", "public"] as const;
        for (const privacy of levels) await db.upsertLogSheet({ ...sheet([]), id: privacy, remarks: "Legacy note" });
        await db.query("alter table log_sheets drop column share_remarks");
        await db.query(`delete from schema_migrations where id = ${db.placeholder(1)}`, ["053_log_sheet_sharing_controls"]);
        for (const privacy of levels) {
          await db.query(`update log_sheets set share_master_data = ${db.placeholder(1)}, share_picture = 'public', share_loglines = 'public', share_metrics = 'public', share_technical_log = 'public', share_skipper = 'public', share_crew = 'public', share_privacy = 'public' where id = ${db.placeholder(2)}`, [privacy, `${context.owner}:${privacy}`]);
        }
        await db.migrate();
        const sheets = (await db.readLogbook()).sheets;
        for (const privacy of levels) {
          const migrated = sheets.find(candidate => candidate.id === privacy)!;
          expect(Object.values(migrated.share!)).toEqual(Array(8).fill(privacy));
          expect(migrated.remarks).toBe("Legacy note");
          expect(migrated.revision).toBe(2);
        }
        await db.migrate();
        expect((await db.readLogbook()).sheets).toEqual(sheets);
        await expect(db.readSharedSheet("private", true, context.owner)).resolves.toBeUndefined();
        await expect(db.readSharedSheet("registered", false, context.owner)).resolves.toBeUndefined();
        await expect(db.readSharedSheet("public", false, context.owner)).resolves.toMatchObject({ sheet: { remarks: "Legacy note" } });
      } finally { await context.cleanup(); }
    });

    it("returns copy capability from source sharing even when visible collections are empty", async () => {
      const context = await setup();
      try {
        await context.database.upsertLogSheet({
          ...sheet([]),
          technicalChecks: [],
          share: {
            masterData: "public", remarks: "public",
            logLines: "public",
            technicalLog: "public",
            picture: "private",
            metrics: "private",
            skipper: "private",
            crew: "private",
          },
        });

        const shared = await context.database.readSharedSheet("sheet", false, context.owner);

        expect(shared?.sheet.lines).toEqual([]);
        expect(shared?.sheet.technicalChecks).toEqual([]);
        expect(shared?.capability).toEqual({ canCopy: true, missingRequiredSections: [], requiresAuthentication: false });
        expect(shared).toMatchObject({ ownerName: "Contract owner", sourceOwnerId: context.owner });
        expect(shared?.ownerAvatar).toMatch(/^https:\/\/secure\.gravatar\.com\/avatar\//);
      } finally { await context.cleanup(); }
    });

    it("shares engine counters only when the technical log is visible", async () => {
      const context = await setup();
      try {
        const source = { ...sheet([]), engineHourCounters: { main: { start: 12, end: 15 } }, share: { masterData: "public", remarks: "public", logLines: "private", technicalLog: "private", picture: "private", metrics: "private", skipper: "private", crew: "private" } as const };
        await context.database.upsertLogSheet(source);
        const hidden = await context.database.readSharedSheet("sheet", false, context.owner);
        expect(hidden?.sheet.engineHourCounters).toBeUndefined();
        const current = (await context.database.readLogbook()).sheets[0];
        await context.database.upsertLogSheet({ ...current, share: { ...source.share, technicalLog: "public" } });
        const visible = await context.database.readSharedSheet("sheet", false, context.owner);
        expect(visible?.sheet.engineHourCounters).toEqual(source.engineHourCounters);
      } finally { await context.cleanup(); }
    });

    it("lists an owner's visible shared sheets in creation order", async () => {
      const context = await setup();
      try {
        await context.database.upsertLogSheet({
          ...sheet([]),
          title: "Visible voyage",
          share: {
            masterData: "public", remarks: "public",
            logLines: "private",
            technicalLog: "private",
            picture: "private",
            metrics: "private",
            skipper: "private",
            crew: "private",
          },
        });
        await context.database.upsertLogSheet({
          ...sheet([]),
          id: "private-sheet",
          title: "Private voyage",
        });

        const collection = await context.database.readSharedSheets(context.owner, false);

        expect(collection).toMatchObject({
          ownerId: context.owner,
          ownerName: "Contract owner",
          sheets: [{ sheet: { id: "sheet", title: "Visible voyage" } }],
        });
      } finally { await context.cleanup(); }
    });

    it("limits demo viewers and copies to public shared sections", async () => {
      const context = await setup();
      try {
        const db = context.database;
        const p = (index: number) => db.placeholder(index);
        await expect(canAccessRegisteredShares(db, context.owner)).resolves.toBe(true);
        await expect(canAccessRegisteredShares(db, "missing-user")).resolves.toBe(false);
        await expect(canAccessRegisteredShares(db)).resolves.toBe(false);
        await db.query(`insert into user_groups (user_id, name) values (${p(1)}, 'demo')`, [context.owner]);
        await expect(canAccessRegisteredShares(db, context.owner)).resolves.toBe(false);
        // A sandbox remains a demo even if its group is removed or it has expired.
        await db.query(`insert into demo_sandboxes (user_id, template_version, expires_at, last_accessed_at) values (${p(1)}, 1, '2000-01-01T00:00:00Z', '2000-01-01T00:00:00Z')`, [context.owner]);
        await db.query(`delete from user_groups where user_id = ${p(1)}`, [context.owner]);
        const access = await canAccessRegisteredShares(db, context.owner);
        expect(access).toBe(false);

        db.forUser(context.other);
        await db.upsertBoat({ ...context.boat, id: "source-boat", revision: undefined });
        const registeredShare = { masterData: "registered", remarks: "registered", logLines: "registered", technicalLog: "registered", picture: "registered", metrics: "registered", skipper: "registered", crew: "registered" } as const;
        await db.upsertCrewMember({ id: "sailor", name: "Registered-only sailor", nationality: "GB", role: "Crew" });
        const sourceImageId = randomUUID();
        await db.createStoredImage(sourceImageId, { data: "data:image/png;base64,Y29weQ==", mimeType: "image/png", width: 2, height: 3 });
        await db.upsertLogSheet({ ...sheet([]), boatId: "source-boat", share: registeredShare, imageId: sourceImageId,
          crew: [{ id: "sailor", embarkationDateTime: "", embarkationPosition: "", disembarkationDateTime: "", disembarkationPosition: "" }] });
        const registeredView = await db.readSharedSheet("sheet", true, context.other);
        expect(registeredView?.sheet.crew).toHaveLength(1);
        expect(registeredView?.sheet.image).toBeDefined();
        await expect(db.readSharedSheet("sheet", access, context.other)).resolves.toBeUndefined();
        await expect(db.readSharedSheet("sheet", access)).resolves.toBeUndefined();
        await expect(db.readSharedSheets(context.other, access)).resolves.toMatchObject({ sheets: [] });
        db.forUser(context.owner);
        await expect(db.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat", includeCrew: true, includePicture: true })).rejects.toMatchObject({ code: "shared_sections_not_visible" });

        db.forUser(context.other);
        const source = (await db.readLogbook()).sheets[0];
        await db.upsertLogSheet({ ...source, share: { ...registeredShare, masterData: "public", remarks: "public", logLines: "public", technicalLog: "public" } });
        const visible = await db.readSharedSheet("sheet", access, context.other);
        expect(visible?.capability.canCopy).toBe(true);
        expect(visible?.sheet).toMatchObject({ crew: [], image: undefined, metrics: undefined });
        await expect(db.readSharedSheets(context.other, access)).resolves.toMatchObject({ sheets: [{ sheet: { id: "sheet" } }] });
        db.forUser(context.owner);
        const copied = await db.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat", includeCrew: true, includePicture: true });
        expect(copied?.crew).toEqual([]);
        expect(copied?.imageId).toBeUndefined();
      } finally { await context.cleanup(); }
    });

    it("copies required shared data with regenerated ids, private defaults, and optional visible crew", async () => {
      const context = await setup();
      try {
        const sourceDb = context.database.forUser(context.other);
        await sourceDb.upsertBoat({ ...context.boat, id: "source-boat", revision: undefined });
        const sourceImageId = randomUUID();
        await sourceDb.createStoredImage(sourceImageId, { data: "data:image/png;base64,Y29weQ==", mimeType: "image/png", width: 2, height: 3 });
        const sourceLine = { ...sampleLogSheets[0].lines[0], courseFieldSources: { ...sampleLogSheets[0].lines[0].courseFieldSources, deviation: "scanned" as const, magneticCourse: "calculated" as const }, id: "source-line", revision: undefined, createdAt: undefined, updatedAt: undefined };
        await sourceDb.upsertCrewMember({ id: "sailor", name: "Sailor", nationality: "GB", role: "Crew" });
        await sourceDb.upsertLogSheet({
          ...sheet([sourceLine]), boatId: "source-boat", title: "Shared voyage", remarks: "A smooth crossing.", technicalChecks: [{ status: "ok", text: "Rig" }],
          crew: [{ id: "sailor", embarkationDateTime: "", embarkationPosition: "", disembarkationDateTime: "", disembarkationPosition: "" }],
          imageId: sourceImageId,
          share: { masterData: "registered", remarks: "registered", logLines: "registered", technicalLog: "registered", picture: "registered", metrics: "private", skipper: "registered", crew: "private" },
        });
        context.database.forUser(context.owner);
        const copied = await context.database.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat", includeCrew: true, includePicture: true });
        expect(copied).toMatchObject({ title: "Shared voyage", status: "Draft", source: "shared", copyProvenance: { sourceOwnerId: context.other, sourceOwnerName: "Other owner", sourceSheetId: "sheet", sourceRevision: expect.any(Number), copiedAt: expect.any(String), sourceTitle: "Shared voyage" }, boatId: "boat", remarks: "A smooth crossing.", technicalChecks: [{ status: "ok", text: "Rig" }], share: { masterData: "private", remarks: "private", logLines: "private", technicalLog: "private", picture: "private", metrics: "private", skipper: "private", crew: "private" } });
        expect(new Date(copied!.copyProvenance!.copiedAt).toISOString()).toBe(copied!.copyProvenance!.copiedAt);
        expect(copied!.id).not.toBe("sheet");
        expect(copied!.lines[0].id).not.toBe("source-line");
        expect(copied!.lines[0].courseFieldSources).toEqual(sourceLine.courseFieldSources);
        expect(copied!.crew).toHaveLength(1);
        expect(copied!.crew[0].id).not.toBe("sailor");
        expect(copied!.imageId).not.toBe(sourceImageId);
        await expect(context.database.readStoredImage(copied!.imageId!)).resolves.toMatchObject({ data: "data:image/png;base64,Y29weQ==", width: 2, height: 3 });
        const calculated = calculateLogSheetMetrics(copied!.lines, copied!.route);
        expect(copied!.metrics).toMatchObject({ motorMiles: calculated.motorMiles, sailMiles: calculated.sailMiles, totalMiles: calculated.totalMiles, motorHours: calculated.motorHours, motionDurationMinutes: calculated.motionDurationMinutes });

        await expect(context.database.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat" })).rejects.toMatchObject({
          code: "duplicate_shared_copy",
          previousCopy: { id: copied!.id, title: "Shared voyage", copiedAt: copied!.copyProvenance!.copiedAt },
        });
        const withoutCrew = await context.database.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat", allowDuplicate: true });
        expect(withoutCrew!.crew).toEqual([]);

        const { lines: _lines, crew: copiedCrew, copyProvenance: _attemptedChange, ...editableCopy } = copied!;
        const edited = await context.database.upsertLogSheet({ ...editableCopy, crew: copiedCrew.map(member => ({ id: member.id, embarkationDateTime: member.embarkationDateTime, embarkationPosition: member.embarkationPosition, disembarkationDateTime: member.disembarkationDateTime, disembarkationPosition: member.disembarkationPosition })), title: "My edited copy" });
        expect(edited!.copyProvenance).toEqual(copied!.copyProvenance);

        sourceDb.forUser(context.other);
        const sourceSheet = (await sourceDb.readLogbook()).sheets.find(candidate => candidate.id === "sheet")!;
        await sourceDb.deleteLogSheet("sheet", sourceSheet.revision!);
        context.database.forUser(context.owner);
        expect((await context.database.readLogbook()).sheets.find(candidate => candidate.id === copied!.id)).toMatchObject({ title: "My edited copy", copyProvenance: copied!.copyProvenance });
        await context.database.deleteLogSheet(copied!.id, edited!.revision!);
        expect((await context.database.readLogbook()).sheets.some(candidate => candidate.id === copied!.id)).toBe(false);
      } finally { await context.cleanup(); }
    });

    async function setupSharedCopy() {
      const context = await setup();
      const db = context.database.forUser(context.other);
      await db.upsertBoat({ ...context.boat, id: "source-boat", revision: undefined });
      const source = await db.upsertLogSheet({ ...sheet(voyageLines()), boatId: "source-boat", title: "Original voyage", remarks: "Original remarks", share: { masterData: "public", remarks: "public", logLines: "public", technicalLog: "public", picture: "public", metrics: "public", skipper: "public", crew: "public" } });
      db.forUser(context.owner);
      const copied = (await db.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat" }))!;
      return { ...context, copied, source: source! };
    }

    it("previews all owned matching copies and updates a selected copy in place", async () => {
      const context = await setupSharedCopy();
      try {
        const db = context.database;
        const another = await db.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat", allowDuplicate: true });
        const local = (await db.upsertLogSheet({ ...context.copied, title: "Local title", status: "Locked", share: context.source.share }))!;
        const preview = (await db.previewSharedCopies(context.other, "sheet"))!;
        expect(preview.copies).toHaveLength(2);
        const target = preview.copies.find(copy => copy.id === local.id)!;
        expect(target).toMatchObject({ title: "Local title", boatId: "boat", boatName: "Contract boat", revision: local.revision, contentVersion: expect.any(String) });
        db.forUser(context.other);
        const changedSource = await db.upsertLogSheet({ ...context.source, title: "Updated source", remarks: "Fresh remarks", technicalChecks: [{ status: "ok", text: "New check" }] });
        db.forUser(context.owner);
        const result = (await db.copySharedSheet(context.other, "sheet", { action: "update", targetCopyId: target.id, expectedRevision: target.revision, expectedContentVersion: target.contentVersion, destinationBoatId: "ignored-for-update" }))!;
        expect(result).toMatchObject({ id: local.id, createdAt: local.createdAt, status: "Locked", boatId: "boat", share: local.share, title: "Updated source", remarks: "Fresh remarks", technicalChecks: [{ status: "ok", text: "New check" }], copyProvenance: { sourceRevision: changedSource!.revision, sourceTitle: "Updated source" } });
        expect(result.revision).toBeGreaterThan(local.revision!);
        expect(result.lines.map(line => line.id)).not.toEqual(local.lines.map(line => line.id));
        expect(result.metrics?.totalMiles).toBe(calculateLogSheetMetrics(result.lines, result.route).totalMiles);
        const stored = (await db.readLogbook()).sheets;
        expect(stored).toHaveLength(2);
        expect(stored.find(candidate => candidate.id === another!.id)?.title).toBe("Original voyage");
        expect((await db.previewSharedCopies(context.other, "sheet"))!.copies[0].id).toBe(local.id);
      } finally { await context.cleanup(); }
    });

    it("rejects stale metadata and independently edited lines before overwriting", async () => {
      const context = await setupSharedCopy();
      try {
        const db = context.database;
        const target = (await db.previewSharedCopies(context.other, "sheet"))!.copies[0];
        const options = { action: "update" as const, targetCopyId: target.id, expectedRevision: target.revision, expectedContentVersion: target.contentVersion, destinationBoatId: "boat" };
        await db.updateLogLine(target.id, context.copied.lines[0].id, { ...context.copied.lines[0], remarks: "Concurrent line edit" });
        await expect(db.copySharedSheet(context.other, "sheet", options)).rejects.toMatchObject({ code: "revision_conflict" });
        const refreshed = (await db.previewSharedCopies(context.other, "sheet"))!.copies[0];
        const local = (await db.readLogbook()).sheets[0];
        await db.upsertLogSheet({ ...local, title: "Concurrent title" });
        await expect(db.copySharedSheet(context.other, "sheet", { ...options, expectedContentVersion: refreshed.contentVersion })).rejects.toMatchObject({ code: "revision_conflict" });
        const stored = (await db.readLogbook()).sheets[0];
        expect(stored.title).toBe("Concurrent title");
        expect(stored.lines[0].remarks).toBe("Concurrent line edit");
      } finally { await context.cleanup(); }
    });

    it("rejects foreign or unrelated update targets and rechecks source permissions", async () => {
      const context = await setupSharedCopy();
      try {
        const db = context.database;
        const target = (await db.previewSharedCopies(context.other, "sheet"))!.copies[0];
        const options = { action: "update" as const, targetCopyId: target.id, expectedRevision: target.revision, expectedContentVersion: target.contentVersion, destinationBoatId: "boat" };
        await db.upsertLogSheet({ ...sheet([]), id: "unrelated" });
        await expect(db.copySharedSheet(context.other, "sheet", { ...options, targetCopyId: "unrelated" })).resolves.toBeUndefined();
        db.forUser(context.other);
        await expect(db.copySharedSheet(context.other, "sheet", options)).resolves.toBeUndefined();
        await db.upsertLogSheet({ ...context.source, share: { ...context.source.share!, technicalLog: "private" } });
        db.forUser(context.owner);
        await expect(db.previewSharedCopies(context.other, "sheet")).rejects.toMatchObject({ code: "shared_sections_not_visible" });
        await expect(db.copySharedSheet(context.other, "sheet", options)).rejects.toMatchObject({ code: "shared_sections_not_visible" });
        expect((await db.readLogbook()).sheets.find(candidate => candidate.id === target.id)?.title).toBe("Original voyage");
      } finally { await context.cleanup(); }
    });

    it("clears omitted pictures and assignments without deleting reusable crew profiles", async () => {
      const context = await setupSharedCopy();
      try {
        const db = context.database;
        await db.upsertCrewMember({ id: "local-crew", name: "Local crew", nationality: "GB", role: "Crew" });
        const imageId = randomUUID();
        await db.createStoredImage(imageId, { data: "data:image/png;base64,Y29weQ==", mimeType: "image/png", width: 2, height: 3 });
        await db.upsertLogSheet({ ...context.copied, imageId, crew: [{ id: "local-crew", embarkationDateTime: "", embarkationPosition: "", disembarkationDateTime: "", disembarkationPosition: "" }] });
        const target = (await db.previewSharedCopies(context.other, "sheet"))!.copies[0];
        const result = await db.copySharedSheet(context.other, "sheet", { action: "update", targetCopyId: target.id, expectedRevision: target.revision, expectedContentVersion: target.contentVersion, destinationBoatId: "boat" });
        expect(result!.crew).toEqual([]);
        expect(result!.imageId).toBeUndefined();
        expect(await db.readStoredImage(imageId)).toBeUndefined();
        expect((await db.readLogbook()).crewMembers?.some(member => member.id === "local-crew")).toBe(true);
      } finally { await context.cleanup(); }
    });

    it("updates on the retained archived boat but rejects invalid locked contents", async () => {
      const context = await setupSharedCopy();
      try {
        const db = context.database;
        await db.upsertBoat({ ...context.boat, archived: true });
        const locked = (await db.upsertLogSheet({ ...context.copied, status: "Locked" }))!;
        const target = (await db.previewSharedCopies(context.other, "sheet"))!.copies[0];
        const options = { action: "update" as const, targetCopyId: target.id, expectedRevision: target.revision, expectedContentVersion: target.contentVersion, destinationBoatId: "boat" };
        const result = await db.copySharedSheet(context.other, "sheet", options);
        expect(result!.status).toBe(locked.status);
        const refreshed = (await db.previewSharedCopies(context.other, "sheet"))!.copies[0];
        db.forUser(context.other);
        const sourceLine = (await db.readLogbook()).sheets[0].lines[0];
        await db.updateLogLine("sheet", sourceLine.id, { ...sourceLine, latitude: null });
        db.forUser(context.owner);
        await expect(db.copySharedSheet(context.other, "sheet", { ...options, expectedRevision: refreshed.revision, expectedContentVersion: refreshed.contentVersion })).rejects.toThrow(/required before locking/);
        expect((await db.readLogbook()).sheets[0].lines[0].latitude).not.toBeNull();
      } finally { await context.cleanup(); }
    });

    it("rolls back an entire update when persistence fails", async () => {
      const context = await setupSharedCopy();
      try {
        const db = context.database;
        const target = (await db.previewSharedCopies(context.other, "sheet"))!.copies[0];
        await harness.installMetricFailure(db);
        await expect(db.copySharedSheet(context.other, "sheet", { action: "update", targetCopyId: target.id, expectedRevision: target.revision, expectedContentVersion: target.contentVersion, destinationBoatId: "boat" })).rejects.toThrow(/metric/i);
        expect((await db.readLogbook()).sheets[0]).toEqual(context.copied);
      } finally { await context.cleanup(); }
    });

    it("counts a copied sheet read by its recipient exactly like a manually created sheet", async () => {
      const context = await setup();
      try {
        const sourceDb = context.database.forUser(context.other);
        await sourceDb.upsertBoat({ ...context.boat, id: "source-boat", revision: undefined });
        const sourceLines = voyageLines();
        const voyage = {
          ...sheet(sourceLines),
          boatId: "source-boat",
          route: { from: "A", to: "B", departed: "2026-09-10T08:00:00Z", arrived: "2026-09-12T08:00:00Z" },
          share: { masterData: "registered", remarks: "registered", logLines: "registered", technicalLog: "registered", picture: "private", metrics: "private", skipper: "private", crew: "private" } as const,
        };
        await sourceDb.upsertLogSheet(voyage);

        context.database.forUser(context.owner);
        const manual = await context.database.upsertLogSheet({ ...voyage, id: "manual", boatId: "boat", share: undefined });
        const copied = await context.database.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat" });
        const recipientSheets = (await context.database.readLogbook()).sheets;
        const recipientCopy = recipientSheets.find(candidate => candidate.id === copied!.id)!;
        const recipientManual = recipientSheets.find(candidate => candidate.id === manual!.id)!;

        expect(recipientCopy.id).not.toBe(voyage.id);
        expect(recipientCopy.lines.map(line => line.id)).not.toEqual(sourceLines.map(line => line.id));
        const copiedMetrics = calculateLogSheetMetrics(recipientCopy.lines, recipientCopy.route);
        const manualMetrics = calculateLogSheetMetrics(recipientManual.lines, recipientManual.route);
        expect(copiedMetrics).toMatchObject({ sailMiles: 9, motorMiles: 6, totalMiles: 15 });
        expect(copiedMetrics).toEqual(manualMetrics);
        expect(recipientCopy.metrics).toMatchObject({
          sailMiles: copiedMetrics.sailMiles,
          motorMiles: copiedMetrics.motorMiles,
          totalMiles: copiedMetrics.totalMiles,
          durationMinutes: copiedMetrics.durationMinutes,
          overallDurationMinutes: copiedMetrics.overallDurationMinutes,
          motionDurationMinutes: copiedMetrics.motionDurationMinutes,
        });

        expect(calculateLogbookStatistics([recipientCopy])).toEqual({ sailMiles: 9, motorMiles: 6, totalMiles: 15, sailingDays: 3, daysAtSea: 3 });
        expect(calculateLogbookStatistics([recipientCopy])).toEqual(calculateLogbookStatistics([recipientManual]));
        expect(calculateLogbookStatistics(recipientSheets)).toEqual({ sailMiles: 18, motorMiles: 12, totalMiles: 30, sailingDays: 3, daysAtSea: 3 });

        const requirements = [
          automaticRequirement("sail", "miles", { propulsion: "sail" }), automaticRequirement("motor", "miles", { propulsion: "motor" }),
          automaticRequirement("total", "miles"), automaticRequirement("sailing-days", "days-sailing"),
          automaticRequirement("sea-days", "days-at-sea"),
        ];
        expect(calculateLicenseProgress(requirements, [recipientCopy]).map(item => item.achievedValue)).toEqual([9, 6, 15, 3, 3]);
        expect(calculateLicenseProgress(requirements, [recipientCopy]).map(item => item.achievedValue))
          .toEqual(calculateLicenseProgress(requirements, [recipientManual]).map(item => item.achievedValue));
      } finally { await context.cleanup(); }
    });

    it("copies empty visible log lines despite private source metrics and contributes zero miles", async () => {
      const context = await setup();
      try {
        const sourceDb = context.database.forUser(context.other);
        await sourceDb.upsertBoat({ ...context.boat, id: "source-boat", revision: undefined });
        await sourceDb.upsertLogSheet({
          ...sheet([]), boatId: "source-boat",
          share: { masterData: "public", remarks: "public", logLines: "public", technicalLog: "public", picture: "private", metrics: "private", skipper: "private", crew: "private" },
        });

        context.database.forUser(context.owner);
        const copied = await context.database.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat" });
        const recipientCopy = (await context.database.readLogbook()).sheets.find(candidate => candidate.id === copied!.id)!;

        expect(recipientCopy.lines).toEqual([]);
        expect(calculateLogSheetMetrics(recipientCopy.lines, recipientCopy.route)).toMatchObject({ sailMiles: 0, motorMiles: 0, totalMiles: 0 });
        expect(calculateLogbookStatistics([recipientCopy])).toEqual({ sailMiles: 0, motorMiles: 0, totalMiles: 0, sailingDays: 0, daysAtSea: 0 });
        expect(calculateLicenseProgress([automaticRequirement("miles", "miles")], [recipientCopy])[0].achievedValue).toBe(0);
      } finally { await context.cleanup(); }
    });

    it("rejects hidden required sections and invalid destination boats", async () => {
      const context = await setup();
      try {
        const sourceDb = context.database.forUser(context.other);
        await sourceDb.upsertBoat({ ...context.boat, id: "source-boat", revision: undefined });
        await sourceDb.upsertLogSheet({ ...sheet([]), boatId: "source-boat", share: { masterData: "public", remarks: "public", logLines: "private", technicalLog: "public", picture: "private", metrics: "private", skipper: "private", crew: "private" } });
        context.database.forUser(context.owner);
        await expect(context.database.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat" })).rejects.toMatchObject({ code: "shared_sections_not_visible" });
        await expect(context.database.copySharedSheet(context.other, "missing", { destinationBoatId: "boat" })).resolves.toBeUndefined();
      } finally { await context.cleanup(); }
    });

    it("rejects missing and archived destination boats", async () => {
      const context = await setup();
      try {
        const sourceDb = context.database.forUser(context.other);
        await sourceDb.upsertBoat({ ...context.boat, id: "source-boat", revision: undefined });
        await sourceDb.upsertLogSheet({ ...sheet([]), boatId: "source-boat", share: { masterData: "public", remarks: "public", logLines: "public", technicalLog: "public", picture: "private", metrics: "private", skipper: "private", crew: "private" } });
        context.database.forUser(context.owner);
        await expect(context.database.copySharedSheet(context.other, "sheet", { destinationBoatId: "missing" })).rejects.toMatchObject({ code: "missing_boat" });
        const archived = await context.database.upsertBoat({ ...context.boat, id: "archived", archived: true, revision: undefined });
        await expect(context.database.copySharedSheet(context.other, "sheet", { destinationBoatId: archived!.id })).rejects.toMatchObject({ code: "archived_boat_for_new_sheet" });
      } finally { await context.cleanup(); }
    });

    it("rolls the complete shared copy back when metric persistence fails", async () => {
      const context = await setup();
      try {
        const sourceDb = context.database.forUser(context.other);
        await sourceDb.upsertBoat({ ...context.boat, id: "source-boat", revision: undefined });
        await sourceDb.upsertLogSheet({ ...sheet([sampleLogSheets[0].lines[0]]), boatId: "source-boat", share: { masterData: "public", remarks: "public", logLines: "public", technicalLog: "public", picture: "private", metrics: "private", skipper: "private", crew: "private" } });
        context.database.forUser(context.owner);
        await harness.installMetricFailure(context.database);
        await expect(context.database.copySharedSheet(context.other, "sheet", { destinationBoatId: "boat" })).rejects.toThrow(/metric/i);
        expect((await context.database.readLogbook()).sheets).toEqual([]);
      } finally { await context.cleanup(); }
    });

    it("enforces image ownership and deterministically removes replaced orphans", async () => {
      const context = await setup();
      try {
        const owned = randomUUID(), replacement = randomUUID(), foreignId = randomUUID();
        const image = { data: "data:image/png;base64,YQ==", mimeType: "image/png", width: 1, height: 1 };
        await context.database.createStoredImage(owned, image);
        await context.database.createStoredImage(replacement, image);
        const boat = await context.database.upsertBoat({ ...context.boat, imageId: owned });
        const foreign = context.database.forUser(context.other);
        await foreign.createStoredImage(foreignId, image);
        context.database.forUser(context.owner);
        await expect(context.database.upsertBoat({ ...boat!, imageId: foreignId })).rejects.toMatchObject({ code: "missing_image", message: "Stored image not found." });
        await expect(context.database.upsertBoat({ ...boat!, imageId: randomUUID() })).rejects.toMatchObject({ code: "missing_image", message: "Stored image not found." });
        await context.database.upsertBoat({ ...boat!, imageId: replacement });
        await expect(context.database.readStoredImage(owned)).resolves.toBeUndefined();
      } finally { await context.cleanup(); }
    });

    it("rolls a line mutation back when metric recalculation fails", async () => {
      const context = await setup();
      try {
        await context.database.upsertLogSheet(sheet([]));
        await harness.installMetricFailure(context.database);
        await expect(context.database.createLogLine("sheet", { ...sampleLogSheets[0].lines[0], id: "rolled-back" })).rejects.toThrow(/metric/i);
        expect((await context.database.readLogbook()).sheets[0].lines).toEqual([]);
      } finally { await context.cleanup(); }
    });
  });
}

function sheet(lines: LogLine[]): LogSheet {
  return { id: "sheet", title: "Contract sheet", status: "Draft", boatId: "boat", route: { from: "", to: "", departed: "", arrived: "" }, crew: [], technicalChecks: [], lines };
}

function voyageLines(): LogLine[] {
  return [
    { ...sampleLogSheets[0].lines[0], id: "source-line-1", time: "2026-09-10T08:00:00Z", latitude: 54, longitude: 10, logNm: 0, sailMiles: 0, motorMiles: 0 },
    { ...sampleLogSheets[0].lines[0], id: "source-line-2", time: "2026-09-11T08:00:00Z", latitude: 54, longitude: 11, logNm: 6, sailMiles: 4, motorMiles: 2 },
    { ...sampleLogSheets[0].lines[0], id: "source-line-3", time: "2026-09-12T08:00:00Z", latitude: 54, longitude: 12, logNm: 15, sailMiles: 5, motorMiles: 4 },
  ];
}

function automaticRequirement(id: string, type: Requirement["type"], filters: Requirement["filters"] = null): Requirement {
  return { id, type, threshold: 100, filters, translationKey: "dashboard.totalMiles", unit: type.includes("miles") ? "nautical-miles" : "days" } as Requirement;
}
