import { emptyTurnState } from "../../models/turn";
import initSqlJs, { type Database as SqlJsDatabase, type SqlValue } from "sql.js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PersistedLogbook } from "../../models/logbook";
import { LogbookDatabase, type QueryResult } from "./logbook-database";
import { runMigrations } from "./migrations";

export class SqliteLogbookDatabase extends LogbookDatabase {
  private db: SqlJsDatabase | undefined;
  private transactionQueue: Promise<void> = Promise.resolve();

  constructor(private databasePath: string) {
    super();
  }

  placeholder() {
    return "?";
  }

  async query<Row>(sql: string, values: unknown[] = []): Promise<QueryResult<Row>> {
    const db = await this.getDb();
    if (sql.trim().toLowerCase().startsWith("select") || /\breturning\b/i.test(sql)) return { rows: selectRows<Row>(db, sql, values) };
    // Focused sheet mutations replace these child collections. `or replace`
    // makes an overlapping retry idempotent at the SQLite constraint boundary.
    const statement = /^insert into (log_lines|sheet_crew_members|log_line_engine_hours)\b/i.test(sql.trim())
      ? sql.replace(/^\s*insert into/i, "insert or replace into")
      : sql;
    if (values.length) db.run(statement, values as SqlValue[]);
    else db.exec(statement);
    return { rows: [] };
  }

  protected async ensureSchema() {
    await runMigrations(this);
  }

  protected async withTransaction<T>(operation: (database: LogbookDatabase) => Promise<T>) {
    return this.serializeTransaction(async () => {
      const db = await this.getDb();
      db.run("begin");
      let result: T;
      try {
        result = await operation(this);
        db.run("commit");
      } catch (error) {
        db.run("rollback");
        throw error;
      }
      await this.persist();
      return result;
    });
  }

  override async flush() {
    await this.persist();
  }

  override async writeLogbook(logbook: PersistedLogbook): Promise<PersistedLogbook> {
    return this.serializeTransaction(async () => {
      await this.ensureSchemaAndBackfill();
      const db = await this.getDb();
      try {
        db.run("begin");
        await this.turns.lock(this.requireOwnerId());
        await this.deleteTables();
        await this.insertSqliteLogbook(logbook);
        await this.crew.ensurePrimaryProfile(this.requireOwnerId());
        const turnState = await this.reconcileStoredTurns(logbook.turnState ?? emptyTurnState());
        db.run("commit");
        await this.persist();
        return {...logbook,turnState};
      } catch (error) {
        db.run("rollback");
        throw error;
      }
    });
  }

  private serializeTransaction<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.transactionQueue.then(operation);
    this.transactionQueue = pending.then(() => undefined, () => undefined);
    return pending;
  }

  protected async insertLogbook(logbook: PersistedLogbook) {
    await this.insertSqliteLogbook(logbook);
  }

  private async getDb() {
    if (this.db) return this.db;
    await mkdir(dirname(this.databasePath), { recursive: true });
    const sql = await initSqlJs({ locateFile: (file) => join(process.cwd(), "node_modules", "sql.js", "dist", file) });
    try {
      this.db = new sql.Database(await readFile(this.databasePath));
    } catch {
      this.db = new sql.Database();
    }
    this.db.run("pragma foreign_keys = on");
    return this.db;
  }

  private async persist() {
    const db = await this.getDb();
    const bytes = db.export();
    // sql.js reopens the connection on export, resetting connection pragmas.
    db.run("pragma foreign_keys = on");
    await writeFile(this.databasePath, Buffer.from(bytes));
  }

  private async insertSqliteLogbook(logbook: PersistedLogbook) {
    const ownerId = this.requireOwnerId();
    const motionStationaryThresholdNm = await this.motionStationaryThresholdNm();
    for (const boat of logbook.boats) await this.boats.insert(boat, ownerId);
    const crewProfiles = new Map([...(logbook.crewMembers ?? []), ...logbook.sheets.flatMap((sheet) => sheet.crew)].map((crew) => [crew.id, crew])).values();
    for (const crew of crewProfiles) await this.crew.insertProfile(crew, ownerId);
    for (const sheet of logbook.sheets) await this.sheets.insert(sheet, ownerId, motionStationaryThresholdNm);
    await this.crew.insertAssignments(logbook.sheets.flatMap((sheet) => sheet.crew.map((crew, sortOrder) => ({ sheetId: sheet.id, sortOrder, crew }))), ownerId);
    await this.lines.insertMany(logbook.sheets.flatMap((sheet) => sheet.lines.map((line, sortOrder) => ({ sheetId: sheet.id, sortOrder, line }))), ownerId);
    for (const sheet of logbook.sheets) await this.sheets.updateMetrics(sheet, sheet.lines, ownerId, motionStationaryThresholdNm);
  }
}

function selectRows<Row>(db: SqlJsDatabase, sql: string, values: unknown[]): Row[] {
  const statement = db.prepare(sql, values as SqlValue[]);
  const rows: Row[] = [];
  try {
    while (statement.step()) rows.push(statement.getAsObject() as Row);
    return rows;
  } finally {
    statement.free();
  }
}
