import { TurnsRepository } from "../repositories/turns-repository";
import { emptyTurnState, type TurnAction } from "../../models/turn";
import { reconcileTurns, applyTurnAction } from "../../domain/logbook/turns";
import { isActionableScannerWarning } from "../logbook-scanner/actionable-warning";
import { hasRequiredLogLineFields } from "../../domain/log-lines/required-fields";
import { updateScannerWarnings } from "../logbook-scanner/update-warnings";
import { LogbookValidationError } from "../validation/logbook";
import { defaultLogSheetShareSettings, type Boat, type CrewMember, type FocusedLogSheet, type LogLine, type LogSheet, type PersistedLogbook } from "../../models/logbook";
import { BoatsRepository } from "../repositories/boats-repository";
import { CrewRepository } from "../repositories/crew-repository";
import { LogLinesRepository } from "../repositories/log-lines-repository";
import { expectedRevision, scopedId, unscopedId } from "../repositories/boats-repository";
import { LogSheetsRepository } from "../repositories/log-sheets-repository";
import { StoredImagesRepository } from "../repositories/stored-images-repository";
import { backfillCrewMemberEncryption } from "./encryption-backfill";
import { createHash } from "node:crypto";
import { canAccessRegisteredShares } from "../registered-share-access";
import { referencedBoatDeletionError, sheetBoatMutationError } from "../../domain/boats/boat-policy";
import { sectionVisibility, sharedSheetCapability, type SectionVisibility, type SharedSheetCapability } from "../../domain/logbook/share-policy";

export type SharedLogSheet = { sheet: LogSheet; boatName: string; boatType?: Boat["type"]; engineLabels?: Record<string, string>; capability: SharedSheetCapability; sourceOwnerId?: string; ownerName?: string; ownerAvatar?: string; showOwnerAvatarOnPrint?: boolean };
export type SharedLogSheetCollection = { ownerId: string; ownerName: string; ownerAvatar?: string; sheets: SharedLogSheet[] };
export type CopySharedLogSheetOptions = { destinationBoatId: string; includeCrew?: boolean; includePicture?: boolean; allowDuplicate?: boolean; action?: "create" | "update"; targetCopyId?: string; expectedRevision?: number; expectedContentVersion?: string };
export type PreviousCopySummary = { id: string; title: string; copiedAt: string };
export type SharedCopyTarget = PreviousCopySummary & { boatId: string; boatName: string; revision: number; contentVersion: string };

export type QueryResult<Row> = { rows: Row[] };

export interface QueryableDatabase {
  placeholder(index: number): string;
  query<Row>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>;
  migrationTransaction?<T>(operation: (database: QueryableDatabase) => Promise<T>): Promise<T>;
}

const emptyLogbook: PersistedLogbook = { boats: [], crewMembers: [], sheets: [] };

export abstract class LogbookDatabase implements QueryableDatabase {
  protected readonly turns = new TurnsRepository(this);
  protected readonly boats = new BoatsRepository(this);
  protected ownerId: string | undefined;
  protected readonly sheets = new LogSheetsRepository(this);
  protected readonly crew = new CrewRepository(this);
  protected readonly lines = new LogLinesRepository(this);
  protected readonly images = new StoredImagesRepository(this);

  abstract placeholder(index: number): string;
  abstract query<Row>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>;
  protected abstract ensureSchema(): Promise<void>;

  protected abstract withTransaction<T>(operation: (database: LogbookDatabase) => Promise<T>): Promise<T>;

  async transaction<T>(operation: (database: LogbookDatabase) => Promise<T>): Promise<T> {
    return this.withTransaction(operation);
  }

  async migrationTransaction<T>(operation: (database: QueryableDatabase) => Promise<T>): Promise<T> {
    return this.withTransaction(operation);
  }

  async flush() {}

  async migrate() {
    await this.ensureSchema();
  }

  forUser(userId: string) {
    if (!userId.trim()) throw new Error("A user id is required to access a logbook.");
    this.ownerId = userId;
    return this;
  }

  protected requireOwnerId() {
    if (!this.ownerId) throw new Error("Logbook database access must be scoped with forUser(userId).");
    return this.ownerId;
  }
  protected async ensureSchemaAndBackfill() {
    await this.ensureSchema();
    await backfillCrewMemberEncryption(this);
  }

  protected abstract insertLogbook(logbook: PersistedLogbook): Promise<void>;

  protected async motionStationaryThresholdNm() {
    const row = (await this.query<{ motion_stationary_threshold_nm?: number | string | null }>(`select motion_stationary_threshold_nm from users where id = ${this.placeholder(1)}`, [this.requireOwnerId()])).rows[0];
    const threshold = Number(row?.motion_stationary_threshold_nm);
    return Number.isFinite(threshold) && threshold >= 0 ? threshold : 0.1;
  }

  async readLogbook(): Promise<PersistedLogbook> {
    await this.ensureSchemaAndBackfill();
    await this.crew.ensurePrimaryProfile(this.requireOwnerId());
    return this.withTransaction(async database => {
      await database.turns.lock(database.requireOwnerId());
      const logbook = await database.readTables();
      const turnState = await database.reconcileStoredTurns();
      return { ...(logbook.boats.length || logbook.sheets.length || logbook.crewMembers.length ? logbook : emptyLogbook), turnState };
    });
  }

  async writeLogbook(logbook: PersistedLogbook): Promise<PersistedLogbook> {
    await this.ensureSchemaAndBackfill();
    await this.replaceTables(logbook);
    return {...logbook,turnState:await this.turns.read(this.requireOwnerId())};
  }

  async createStoredImage(id: string, image: import("../../models/stored-image").StoredImage) {
    await this.ensureSchema();
    return this.images.create(id, this.requireOwnerId(), image);
  }

  async readStoredImage(id: string) {
    await this.ensureSchema();
    return this.images.findById(id, this.requireOwnerId());
  }

  async deleteStoredImage(id: string) {
    await this.ensureSchema();
    return this.images.delete(id, this.requireOwnerId());
  }

  async upsertBoat(boat: Boat) {
    // Boat writes do not read or write crew details. Running the crew encryption
    // backfill here made an otherwise valid boat create depend on the crew
    // encryption key and could reject it before the boat transaction even began.
    await this.ensureSchema();
    return this.withTurnTransaction(async (database) => {
      const ownerId = database.requireOwnerId();
      const previousImageId = (await database.boats.findById(boat.id, ownerId))?.image_id ?? undefined;
      const nextImageId = boat.imageId ?? boat.image?.id;
      await database.images.assertOwned(nextImageId, ownerId);
      await database.boats.upsert(boat, ownerId);
      if (previousImageId !== nextImageId) await database.images.deleteIfOrphaned(previousImageId, ownerId);
      const row = await database.boats.findById(boat.id, ownerId);
      return row ? withoutImageBytes(LogSheetsRepository.toLogbook([row], [], [], []).boats[0]) : undefined;
    });
  }

  async deleteBoat(id: string, revision: number) {
    // Like upserts, focused boat deletions never access crew data.
    await this.ensureSchema();
    return this.withTurnTransaction(async (database) => {
      const ownerId = database.requireOwnerId();
      const row = await database.boats.findById(id, ownerId);
      if (!row) return undefined;
      if (Number(row.revision) !== expectedRevision(revision)) throw Object.assign(new Error("The boat was changed by another request."), { code: "revision_conflict" });
      const entity = LogSheetsRepository.toLogbook([row], [], [], []).boats[0];
      const imageId = row.image_id ?? undefined;
      const policyError = referencedBoatDeletionError(entity, await database.boats.isReferenced(id, ownerId));
      if (policyError) throw Object.assign(new Error(policyError.message), { code: policyError.code });
      await database.boats.delete(id, ownerId, revision);
      await database.images.deleteIfOrphaned(imageId, ownerId);
      return entity;
    });
  }

  async upsertCrewMember(crew: CrewMember) {
    await this.ensureSchemaAndBackfill();
    return this.withTurnTransaction(async (database) => {
      const ownerId = database.requireOwnerId();
      const previousImageId = (await database.crew.findProfile(crew.id, ownerId))?.image_id ?? undefined;
      const nextImageId = crew.imageId ?? crew.image?.id;
      await database.images.assertOwned(nextImageId, ownerId);
      await database.crew.upsert(crew, ownerId);
      if (previousImageId !== nextImageId) await database.images.deleteIfOrphaned(previousImageId, ownerId);
      const row = await database.crew.findProfile(crew.id, ownerId);
      return row ? withoutImageBytes(LogSheetsRepository.toLogbook([], [], [], [], [row]).crewMembers[0]) : undefined;
    });
  }

  async deleteCrewMember(id: string, revision: number) {
    await this.ensureSchemaAndBackfill();
    return this.withTurnTransaction(async (database) => {
      const ownerId = database.requireOwnerId();
      const row = await database.crew.findProfile(id, ownerId);
      if (!row) return undefined;
      const entity = LogSheetsRepository.toLogbook([], [], [], [], [row]).crewMembers[0];
      const imageId = row.image_id ?? undefined;
      await database.crew.delete(id, ownerId, revision);
      await database.images.deleteIfOrphaned(imageId, ownerId);
      return entity;
    });
  }

  async upsertLogSheet(sheet: LogSheet | FocusedLogSheet) {
    await this.ensureSchemaAndBackfill();
    return this.withTurnTransaction(async (database) => {
      const ownerId = database.requireOwnerId();
      const boatRow = await database.boats.findById(sheet.boatId, ownerId);
      const prior = await database.sheets.findById(sheet.id, ownerId);
      const previousImageId = prior?.image_id ?? undefined;
      const nextImageId = sheet.imageId ?? sheet.image?.id;
      await database.images.assertOwned(nextImageId, ownerId);
      const policyError = sheetBoatMutationError(boatRow ? { name: boatRow.name, archived: Boolean(boatRow.archived) } : undefined, Boolean(prior && prior.boat_id === scopedId(ownerId, sheet.boatId)));
      if (policyError) throw Object.assign(new Error(policyError.message), { code: policyError.code });
      if (!boatRow) throw new Error("Boat policy failed to reject a missing boat.");
      const threshold = await database.motionStationaryThresholdNm();
      const submittedLines = "lines" in sheet ? sheet.lines : [];
      const persistedLineRows = prior ? await database.lines.findForSheet(prior.id) : [];
      const persistedLines = prior ? LogSheetsRepository.toLogbook([], [prior], [], persistedLineRows).sheets[0].lines : [];
      const effectiveLines = prior ? persistedLines : submittedLines;
      if (sheet.status === "Locked" && prior?.status !== "Locked" && effectiveLines.some(line => !hasRequiredLogLineFields(line, sheet.route))) throw new LogbookValidationError("Date, time with timezone, latitude and longitude are required before locking.");
      if (sheet.scannerWarnings?.some(warning => isActionableScannerWarning(warning) && !warning.acknowledgedAt)) sheet = { ...sheet, scannerWarningsDismissed: false };
      await database.sheets.upsert({ ...sheet, crew: [], lines: persistedLines }, ownerId, threshold);
      await database.crew.replaceAssignments(sheet.id, sheet.crew, ownerId);
      // Focused sheet writes own metadata and assignments only. Log lines are
      // independently versioned resources and are never collection-replaced.
      // Internal imports may still seed a brand-new aggregate in one operation;
      // focused HTTP creates always pass an empty collection.
      if (!prior && submittedLines.length) await database.lines.insertMany(submittedLines.map((line, sortOrder) => ({ sheetId: sheet.id, sortOrder, line })), ownerId);
      if (!prior && submittedLines.length) {
        const createdRow = (await database.sheets.findById(sheet.id, ownerId))!;
        const createdLineRows = await database.lines.findForSheet(createdRow.id);
        const createdLines = LogSheetsRepository.toLogbook([], [createdRow], [], createdLineRows).sheets[0].lines;
        await database.sheets.updateMetrics(sheet, createdLines, ownerId, threshold);
      }
      if (previousImageId !== nextImageId) await database.images.deleteIfOrphaned(previousImageId, ownerId);
      const [row, crew, lines] = await Promise.all([database.sheets.findById(sheet.id, ownerId), database.crew.findForSheet(scopedId(ownerId, sheet.id), ownerId), database.lines.findForSheet(scopedId(ownerId, sheet.id))]);
      return row ? withoutImageBytes(LogSheetsRepository.toLogbook([], [row], crew, lines).sheets[0]) : undefined;
    });
  }

  /** Creates a new sheet and its independently addressable lines atomically. */
  async createLogSheetAggregate(sheet: Omit<LogSheet, "lines">, lines: LogLine[]) {
    await this.ensureSchemaAndBackfill();
    return this.withTurnTransaction(async (database) => {
      const ownerId = database.requireOwnerId();
      if (await database.sheets.findById(sheet.id, ownerId)) throw new Error("A log sheet with this id already exists.");

      const boatRow = await database.boats.findById(sheet.boatId, ownerId);
      const policyError = sheetBoatMutationError(boatRow ? { name: boatRow.name, archived: Boolean(boatRow.archived) } : undefined, false);
      if (policyError) throw Object.assign(new Error(policyError.message), { code: policyError.code });
      if (!boatRow) throw new Error("Boat policy failed to reject a missing boat.");

      await database.images.assertOwned(sheet.imageId ?? sheet.image?.id, ownerId);
      for (const member of sheet.crew) await database.images.assertOwned(member.imageId ?? member.image?.id, ownerId);

      const focusedSheet: LogSheet = { ...sheet, lines: [] };
      const threshold = await database.motionStationaryThresholdNm();
      await database.sheets.insert(focusedSheet, ownerId, threshold);
      await database.crew.replaceAssignments(sheet.id, sheet.crew, ownerId);
      for (const line of lines) {
        const created = await database.lines.create(sheet.id, line, ownerId);
        if (!created) throw new Error("The new log sheet could not be addressed while creating its lines.");
      }

      const row = (await database.sheets.findById(sheet.id, ownerId))!;
      const lineRows = await database.lines.findForSheet(row.id);
      const persistedLines = LogSheetsRepository.toLogbook([], [row], [], lineRows).sheets[0].lines;
      await database.sheets.updateMetrics(sheet, persistedLines, ownerId, threshold);
      const [createdRow, crew] = await Promise.all([
        database.sheets.findById(sheet.id, ownerId),
        database.crew.findForSheet(row.id, ownerId),
      ]);
      return createdRow ? withoutImageBytes(LogSheetsRepository.toLogbook([], [createdRow], crew, lineRows).sheets[0]) : undefined;
    });
  }

  async deleteLogSheet(id: string, revision: number) {
    await this.ensureSchemaAndBackfill();
    return this.withTurnTransaction(async (database) => {
      const ownerId = database.requireOwnerId();
      const row = await database.sheets.findById(id, ownerId);
      if (!row) return undefined;
      const [crew, lines] = await Promise.all([database.crew.findForSheet(row.id, ownerId), database.lines.findForSheet(row.id)]);
      const entity = LogSheetsRepository.toLogbook([], [row], crew, lines).sheets[0];
      const imageId = row.image_id ?? undefined;
      await database.sheets.delete(id, ownerId, revision);
      await database.images.deleteIfOrphaned(imageId, ownerId);
      return entity;
    });
  }

  async createLogLine(sheetId: string, line: LogLine) {
    return this.mutateLogLines(sheetId, database => database.lines.create(sheetId, line, database.requireOwnerId()));
  }

  async updateLogLine(sheetId: string, lineId: string, line: LogLine) {
    return this.mutateLogLines(sheetId, database => database.lines.update(sheetId, lineId, line, database.requireOwnerId()));
  }

  async deleteLogLine(sheetId: string, lineId: string, revision: number) {
    return this.mutateLogLines(sheetId, database => database.lines.delete(sheetId, lineId, database.requireOwnerId(), revision));
  }

  async reorderLogLines(sheetId: string, lineIds: string[]) {
    return this.mutateLogLines(sheetId, database => database.lines.reorder(sheetId, lineIds, database.requireOwnerId()));
  }

  private async mutateLogLines<T>(sheetId: string, mutation: (database: LogbookDatabase) => Promise<T | undefined>) {
    // Line mutations only read sheet metadata and line rows. Crew encryption is
    // deliberately outside this focused persistence path.
    await this.ensureSchema();
    return this.withTurnTransaction(async database => {
      const ownerId = database.requireOwnerId();
      const sheetRow = await database.sheets.findById(sheetId, ownerId, true);
      if (!sheetRow) return undefined;
      const beforeRows = sheetRow.scanner_warnings ? await database.lines.findForSheet(sheetRow.id) : [];
      const before = LogSheetsRepository.toLogbook([], [sheetRow], [], beforeRows).sheets[0];
      const result = await mutation(database);
      if (result === undefined) return undefined;
      const lines = await database.lines.findForSheet(sheetRow.id);
      const sheet = LogSheetsRepository.toLogbook([], [sheetRow], [], lines).sheets[0];
      if (before.scannerWarnings?.length) {
        const warnings = updateScannerWarnings(before.scannerWarnings, before.lines, sheet.lines, new Date().toISOString());
        if (JSON.stringify(warnings) !== JSON.stringify(before.scannerWarnings)) {
          await database.sheets.updateScannerWarnings(before, warnings, ownerId);
        }
      }
      await database.sheets.updateMetrics(sheet, sheet.lines, ownerId, await database.motionStationaryThresholdNm());
      return result;
    });
  }

  async readSharedSheet(sheetId: string, isAuthenticated: boolean, ownerId?: string): Promise<SharedLogSheet | undefined> {
    await this.ensureSchemaAndBackfill();
    const sharedRow = ownerId
      ? await this.sheets.findSharedByScopedId(scopedId(ownerId, sheetId))
      : await this.sheets.findSharedByUnscopedId(sheetId);
    if (!sharedRow?.owner_id) return undefined;

    const share = LogSheetsRepository.toLogbook([], [sharedRow], [], []).sheets[0]?.share ?? defaultLogSheetShareSettings;
    const visibility = sectionVisibility(share, isAuthenticated);
    const capability = sharedSheetCapability(share, isAuthenticated);
    if (!Object.values(visibility).some(Boolean)) return undefined;

    const [boatRow, crewRows, lineRows] = await Promise.all([
      visibility.masterData ? this.boats.findByScopedId(sharedRow.boat_id) : undefined,
      (visibility.skipper || visibility.crew) ? this.crew.findForSheet(sharedRow.id, sharedRow.owner_id) : [],
      visibility.logLines ? this.lines.findForSheet(sharedRow.id) : [],
    ]);
    const logbook = LogSheetsRepository.toLogbook(boatRow ? [boatRow] : [], [sharedRow], crewRows, lineRows);
    const sheet = logbook.sheets[0];
    if (!sheet) return undefined;
    const boat = logbook.boats.find((candidate) => candidate.id === sheet.boatId);
    const owner = (await this.query<{ name: string; email: string; avatar_data: string | null; avatar_mime_type: string | null; show_avatar_on_print: number | boolean }>(
      `select name, email, avatar_data, avatar_mime_type, show_avatar_on_print from users where id = ${this.placeholder(1)}`,
      [sharedRow.owner_id],
    )).rows[0];
    const showOwnerAvatarOnPrint = owner ? Boolean(owner.show_avatar_on_print) : false;
    const ownerAvatar = owner
      ? owner.avatar_data && owner.avatar_mime_type
        ? `data:${owner.avatar_mime_type};base64,${owner.avatar_data}`
        : `https://secure.gravatar.com/avatar/${createHash("sha256").update(owner.email.trim().toLowerCase()).digest("hex")}?s=256&d=mp`
      : undefined;
    return { sheet: filterSharedSheet(sheet, visibility), boatName: visibility.masterData ? boat?.name ?? "" : "", boatType: visibility.masterData ? boat?.type : undefined, engineLabels: boat ? Object.fromEntries((boat.engines ?? []).map(engine => [engine.id, engine.label])) : undefined, capability, sourceOwnerId: sharedRow.owner_id, ownerName: owner?.name, ownerAvatar, showOwnerAvatarOnPrint };
  }

  async readSharedSheets(ownerId: string, isAuthenticated: boolean): Promise<SharedLogSheetCollection | undefined> {
    await this.ensureSchemaAndBackfill();
    const owner = (await this.query<{ name: string; email: string; avatar_data: string | null; avatar_mime_type: string | null }>(
      `select name, email, avatar_data, avatar_mime_type from users where id = ${this.placeholder(1)} limit 1`,
      [ownerId],
    )).rows[0];
    if (!owner) return undefined;
    const rows = (await this.query<{ id: string }>(
      `select id from log_sheets where owner_id = ${this.placeholder(1)} order by created_at, title`,
      [ownerId],
    )).rows;
    const sheets: SharedLogSheet[] = [];
    for (const row of rows) {
      const shared = await this.readSharedSheet(unscopedId(row.id), isAuthenticated, ownerId);
      if (shared) sheets.push(shared);
    }
    const ownerAvatar = owner.avatar_data && owner.avatar_mime_type
      ? `data:${owner.avatar_mime_type};base64,${owner.avatar_data}`
      : `https://secure.gravatar.com/avatar/${createHash("sha256").update(owner.email.trim().toLowerCase()).digest("hex")}?s=256&d=mp`;
    return { ownerId, ownerName: owner.name, ownerAvatar, sheets };
  }

  async previewSharedCopies(sourceOwnerId: string, sourceSheetId: string): Promise<{ copies: SharedCopyTarget[] } | undefined> {
    await this.ensureSchemaAndBackfill();
    const recipientId = this.requireOwnerId();
    const access = await canAccessRegisteredShares(this, recipientId);
    const shared = await this.readSharedSheet(sourceSheetId, access, sourceOwnerId);
    if (!shared) return undefined;
    if (!shared.capability.canCopy) throw Object.assign(new Error("The required shared sections are not visible."), { code: "shared_sections_not_visible" });
    const rows = await this.sheets.findCopies(recipientId, sourceOwnerId, sourceSheetId);
    const copies = await Promise.all(rows.map(async row => ({
      id: unscopedId(row.id), title: row.title, boatId: unscopedId(row.boat_id), boatName: row.boat_name,
      copiedAt: new Date(row.copied_at ?? row.created_at!).toISOString(), revision: Number(row.revision),
      contentVersion: copyContentVersion(await this.lines.findForSheet(row.id)),
    })));
    return { copies };
  }

  /** Copies a shared sheet into the currently scoped owner's logbook in one transaction. */
  async copySharedSheet(sourceOwnerId: string, sourceSheetId: string, options: CopySharedLogSheetOptions): Promise<LogSheet | undefined> {
    await this.ensureSchemaAndBackfill();
    return this.withTurnTransaction(async database => {
      const recipientId = database.requireOwnerId();
      const sourceRow = await database.sheets.findSharedByScopedId(scopedId(sourceOwnerId, sourceSheetId));
      if (!sourceRow?.owner_id || sourceRow.owner_id !== sourceOwnerId) return undefined;

      const targetRow = options.action === "update" && options.targetCopyId
        ? await database.sheets.findById(options.targetCopyId, recipientId, true) : undefined;
      if (options.action === "update" && (!targetRow || targetRow.source !== "shared" || targetRow.source_owner_id !== sourceOwnerId || targetRow.source_sheet_id !== sourceSheetId)) return undefined;
      const target = targetRow ? LogSheetsRepository.toLogbook([], [targetRow], [], []).sheets[0] : undefined;
      if (targetRow && (Number(targetRow.revision) !== options.expectedRevision || copyContentVersion(await database.lines.findForSheet(targetRow.id)) !== options.expectedContentVersion)) {
        throw Object.assign(new Error("The copy changed. Review it again before updating."), { code: "revision_conflict" });
      }
      const previousRow = await database.sheets.findPreviousCopy(recipientId, sourceOwnerId, sourceSheetId);
      if (previousRow && !target && !options.allowDuplicate) {
        const previousCopy: PreviousCopySummary = {
          id: unscopedId(previousRow.id),
          title: previousRow.title,
          copiedAt: previousRow.copied_at ? new Date(previousRow.copied_at).toISOString() : new Date(previousRow.created_at!).toISOString(),
        };
        throw Object.assign(new Error("This shared sheet was copied before."), { code: "duplicate_shared_copy", previousCopy });
      }

      const sourceShell = LogSheetsRepository.toLogbook([], [sourceRow], [], []).sheets[0];
      const registeredAccess = await canAccessRegisteredShares(database, recipientId);
      const visibility = sectionVisibility(sourceShell.share ?? defaultLogSheetShareSettings, registeredAccess);
      if (!visibility.masterData || !visibility.logLines || !visibility.technicalLog) {
        throw Object.assign(new Error("The required shared sections are not visible."), { code: "shared_sections_not_visible" });
      }

      const destinationBoatId = target?.boatId ?? options.destinationBoatId;
      const boatRow = await database.boats.findById(destinationBoatId, recipientId);
      const policyError = sheetBoatMutationError(boatRow ? { name: boatRow.name, archived: Boolean(boatRow.archived) } : undefined, Boolean(target));
      if (policyError) throw Object.assign(new Error(policyError.message), { code: policyError.code });

      const [sourceCrewRows, sourceLineRows] = await Promise.all([
        options.includeCrew && (visibility.crew || visibility.skipper) ? database.crew.findForSheet(sourceRow.id, sourceOwnerId) : [],
        database.lines.findForSheet(sourceRow.id),
      ]);
      const source = LogSheetsRepository.toLogbook([], [sourceRow], sourceCrewRows, sourceLineRows).sheets[0];
      const sourceOwner = (await database.query<{ name: string }>(
        `select name from users where id = ${database.placeholder(1)} limit 1`,
        [sourceOwnerId],
      )).rows[0];
      const sheetId = target?.id ?? crypto.randomUUID();
      const copiedAt = new Date().toISOString();
      const lines = source.lines.map(({ revision: _revision, createdAt: _createdAt, updatedAt: _updatedAt, id: _id, ...line }) => ({ ...line, id: crypto.randomUUID() }));

      let imageId: string | undefined;
      if (options.includePicture && visibility.picture && source.image) {
        imageId = crypto.randomUUID();
        await database.images.create(imageId, recipientId, { data: source.image.data, mimeType: source.image.mimeType, width: source.image.width, height: source.image.height });
      }

      const crew = source.crew.filter((_, index) => index === 0 ? visibility.skipper : visibility.crew).map(member => {
        const id = crypto.randomUUID();
        const { revision: _revision, createdAt: _createdAt, updatedAt: _updatedAt, image: _image, imageId: _imageId, isPrimary: _primary, ...copy } = member;
        return { ...copy, id, isPrimary: false };
      });
      for (const member of crew) await database.crew.insertProfile(member, recipientId);

      if (target?.status === "Locked" && lines.some(line => !hasRequiredLogLineFields(line, source.route))) {
        throw new LogbookValidationError("Date, time with timezone, latitude and longitude are required before locking.");
      }
      const copied: LogSheet = {
        id: sheetId,
        ...(target ? { revision: target.revision } : {}),
        title: source.title,
        status: target?.status ?? "Draft",
        source: "shared",
        copyProvenance: { sourceOwnerId, sourceOwnerName: sourceOwner?.name ?? sourceOwnerId, sourceSheetId, sourceRevision: Number(sourceRow.revision ?? 1), copiedAt, sourceTitle: source.title },
        boatId: destinationBoatId,
        route: { ...source.route },
        crew,
        remarks: visibility.remarks ? source.remarks ?? "" : "",
        technicalChecks: source.technicalChecks.map(check => ({ ...check })),
        engineHourCounters: { ...source.engineHourCounters },
        ...(imageId ? { imageId } : {}),
        lines: [],
        share: { ...(target?.share ?? defaultLogSheetShareSettings) },
      };
      const threshold = await database.motionStationaryThresholdNm();
      if (target) {
        await database.sheets.upsert(copied, recipientId, threshold);
        await database.sheets.refreshCopyProvenance(copied, recipientId);
        await database.query(`delete from log_line_engine_hours where sheet_id = ${database.placeholder(1)}`, [scopedId(recipientId, sheetId)]);
        await database.query(`delete from log_lines where sheet_id = ${database.placeholder(1)}`, [scopedId(recipientId, sheetId)]);
      } else {
        await database.sheets.insert(copied, recipientId, threshold);
      }
      await database.crew.replaceAssignments(sheetId, crew, recipientId);
      for (const line of lines) {
        if (!await database.lines.create(sheetId, line, recipientId)) throw new Error("The copied log line could not be created.");
      }
      const row = (await database.sheets.findById(sheetId, recipientId))!;
      const lineRows = await database.lines.findForSheet(row.id);
      const persistedLines = LogSheetsRepository.toLogbook([], [row], [], lineRows).sheets[0].lines;
      await database.sheets.updateMetrics(copied, persistedLines, recipientId, threshold);
      if (targetRow?.image_id !== imageId) await database.images.deleteIfOrphaned(targetRow?.image_id ?? undefined, recipientId);
      const [createdRow, createdCrew] = await Promise.all([database.sheets.findById(sheetId, recipientId), database.crew.findForSheet(row.id, recipientId)]);
      return createdRow ? withoutImageBytes(LogSheetsRepository.toLogbook([], [createdRow], createdCrew, lineRows).sheets[0]) : undefined;
    });
  }

  private async withTurnTransaction<T>(operation: (database: LogbookDatabase) => Promise<T>): Promise<T> {
    return this.withTransaction(async database => {
      const ownerId = database.requireOwnerId();
      await database.turns.lock(ownerId);
      const result = await operation(database);
      await database.reconcileStoredTurns();
      return result;
    });
  }

  protected async reconcileStoredTurns(imported?: import("../../models/turn").TurnState) {
    const ownerId = this.requireOwnerId();
    await this.turns.lock(ownerId);
    const previous = await this.turns.read(ownerId);
    const [sheets, lines] = await Promise.all([this.sheets.findAll(ownerId), this.lines.findAll(ownerId)]);
    const logbook = LogSheetsRepository.toLogbook([], sheets, [], lines);
    const assignments = (await this.query(`select sheet_id, crew_member_id, embarkation_datetime, disembarkation_datetime from sheet_crew_members where sheet_id in (select id from log_sheets where owner_id = ${this.placeholder(1)}) order by sheet_id, crew_member_id`, [ownerId])).rows;
    const sourceVersion = createHash("sha256").update(JSON.stringify([sheets.map(sheet => [sheet.id,sheet.title,sheet.boat_id,sheet.route]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))),lines.map(line=>[line.sheet_id,line.id,line.time,line.log_nm,line.sail_miles,line.motor_miles,line.latitude,line.longitude,line.engineHours]),assignments])).digest("hex");
    if (
      !imported &&
      previous.sourceVersion === sourceVersion &&
      !("dismissed" in previous)
    ) return previous;
    return this.turns.save(ownerId, {...reconcileTurns(logbook.sheets, imported ?? previous),sourceVersion}, previous);
  }

  async mutateTurns(revision: number, action: TurnAction) {
    await this.ensureSchemaAndBackfill();
    return this.withTransaction(async database => {
      const ownerId = database.requireOwnerId();
      await database.turns.lock(ownerId);
      const previous = await database.turns.read(ownerId);
      if (revision !== previous.revision) throw Object.assign(new Error("Turns changed. Refresh and retry."), { code: "revision_conflict" });
      const logbook = await database.readTables();
      const next = applyTurnAction(logbook.sheets, previous, action, await database.motionStationaryThresholdNm());
      return database.turns.save(ownerId, next, previous);
    });
  }

  protected async readTables(): Promise<PersistedLogbook> {
    const ownerId = this.requireOwnerId();
    const [boats, sheets, crewProfiles, crew, lines] = await Promise.all([
      this.boats.findAll(ownerId),
      this.sheets.findAll(ownerId),
      this.crew.findProfiles(ownerId),
      this.crew.findAll(ownerId),
      this.lines.findAll(ownerId),
    ]);
    return LogSheetsRepository.toLogbook(boats, sheets, crew, lines, crewProfiles);
  }

  protected async deleteTables() {
    const ownerId = this.requireOwnerId();
    await this.lines.deleteAll(ownerId);
    await this.crew.deleteAll(ownerId);
    await this.sheets.deleteAll(ownerId);
    await this.boats.deleteAll(ownerId);
  }

  private async replaceTables(logbook: PersistedLogbook) {
    await this.turns.lock(this.requireOwnerId());
    await this.deleteTables();
    await this.insertLogbook(logbook);
    await this.crew.ensurePrimaryProfile(this.requireOwnerId());
    await this.reconcileStoredTurns(logbook.turnState ?? emptyTurnState());
  }
}

/** Focused mutations return stable references; image bytes have their own endpoint. */
function withoutImageBytes<T extends Boat | CrewMember | LogSheet>(entity: T): T {
  const result = { ...entity };
  delete result.image;
  if ("crew" in result) result.crew = result.crew.map(member => {
    const reference = { ...member };
    delete reference.image;
    return reference;
  });
  return result;
}

function filterSharedSheet(sheet: LogSheet, visibility: SectionVisibility): LogSheet {
  const { scannerWarnings: _warnings, scannerWarningsDismissed: _dismissed, verificationNote: _note, ...sharedSheet } = sheet;
  const crew = visibility.crew
    ? sheet.crew.filter((_, index) => visibility.skipper || index !== 0)
    : visibility.skipper && sheet.crew[0]
      ? [sheet.crew[0]]
      : [];
  return {
    ...sharedSheet,
    boatId: visibility.masterData ? sheet.boatId : "",
    route: visibility.masterData ? sheet.route : { from: "", to: "", departed: "", arrived: "" },
    image: visibility.picture ? sheet.image : undefined,
    lines: visibility.logLines ? sheet.lines : [],
    metrics: visibility.metrics ? sheet.metrics : undefined,
    technicalChecks: visibility.technicalLog ? sheet.technicalChecks : [],
    engineHourCounters: visibility.technicalLog ? sheet.engineHourCounters : undefined,
    remarks: visibility.remarks ? sheet.remarks : undefined,
    crew,
  };
}

/** Lines have independent revisions, so a sheet revision alone cannot detect edits. */
function copyContentVersion(rows: unknown[]) {
  return createHash("sha256").update(JSON.stringify(rows, (_key, value) => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))) : value)).digest("hex");
}
