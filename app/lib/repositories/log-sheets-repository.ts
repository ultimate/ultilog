import { nullableNumber } from "../log-input";
import { isActionableScannerWarning } from "../logbook-scanner/actionable-warning";
import { normalizeLegacySharing } from "../../domain/logbook/share-policy";
import { calculateLogSheetMetrics } from "../../domain/logbook/sheet-metrics";
import { defaultLogSheetShareSettings, normalizeDeviationTable, type Boat, type BoatRow, type CrewMemberRow, type LogLine, type LogLineRow, type LogSheet, type LogSheetRow, type PersistedLogbook, type ScannerWarning, type StoredLogSheet } from "../../models/logbook";
import type { QueryableDatabase } from "../db/logbook-database";
import { expectedRevision, imageFromRow, imageValues, scopedId, unscopedId } from "./boats-repository";

export class LogSheetsRepository {
  constructor(private db: QueryableDatabase) {}

  async findAll(ownerId: string) {
    const rows = (await this.db.query<LogSheetRow>(`select log_sheets.*, stored_images.data as image_data, stored_images.mime_type as image_mime_type, stored_images.width as image_width, stored_images.height as image_height from log_sheets left join stored_images on stored_images.id = log_sheets.image_id and stored_images.owner_id = log_sheets.owner_id where log_sheets.owner_id = ${this.db.placeholder(1)}`, [ownerId])).rows;
    return rows.sort((left, right) => routeStart(right).localeCompare(routeStart(left)) || left.title.localeCompare(right.title));
  }

  async findById(id: string, ownerId: string, lock = false) {
    return (await this.db.query<LogSheetRow>(`select log_sheets.*, stored_images.data as image_data, stored_images.mime_type as image_mime_type, stored_images.width as image_width, stored_images.height as image_height from log_sheets left join stored_images on stored_images.id = log_sheets.image_id and stored_images.owner_id = log_sheets.owner_id where log_sheets.id = ${this.db.placeholder(1)} and log_sheets.owner_id = ${this.db.placeholder(2)} limit 1${lock && this.db.placeholder(1) === "$1" ? " for update of log_sheets" : ""}`, [scopedId(ownerId, id), ownerId])).rows[0];
  }

  async findPreviousCopy(ownerId: string, sourceOwnerId: string, sourceSheetId: string) {
    return (await this.db.query<LogSheetRow>(`select * from log_sheets where owner_id = ${this.db.placeholder(1)} and source_owner_id = ${this.db.placeholder(2)} and source_sheet_id = ${this.db.placeholder(3)} order by copied_at desc limit 1`, [ownerId, sourceOwnerId, sourceSheetId])).rows[0];
  }

  async findCopies(ownerId: string, sourceOwnerId: string, sourceSheetId: string) {
    return (await this.db.query<LogSheetRow & { boat_name: string }>(`select log_sheets.*, boats.name as boat_name from log_sheets join boats on boats.id = log_sheets.boat_id and boats.owner_id = log_sheets.owner_id where log_sheets.owner_id = ${this.db.placeholder(1)} and source_owner_id = ${this.db.placeholder(2)} and source_sheet_id = ${this.db.placeholder(3)} order by copied_at desc, log_sheets.id`, [ownerId, sourceOwnerId, sourceSheetId])).rows;
  }

  /** Only the dedicated shared-copy operation may refresh provenance. */
  async refreshCopyProvenance(sheet: LogSheet, ownerId: string) {
    const provenance = sheet.copyProvenance!;
    await this.db.query(`update log_sheets set source_owner_name = ${this.db.placeholder(1)}, source_revision = ${this.db.placeholder(2)}, copied_at = ${this.db.placeholder(3)}, source_title = ${this.db.placeholder(4)} where id = ${this.db.placeholder(5)} and owner_id = ${this.db.placeholder(6)}`, [provenance.sourceOwnerName, provenance.sourceRevision, provenance.copiedAt, provenance.sourceTitle, scopedId(ownerId, sheet.id), ownerId]);
  }

  async upsert(sheet: LogSheet, ownerId: string, motionStationaryThresholdNm = 0.1) {
    const existing = await this.findById(sheet.id, ownerId);
    if (!existing) return this.insert(sheet, ownerId, motionStationaryThresholdNm);

    sheet = { ...sheet, share: normalizeLegacySharing(sheet.share ?? defaultLogSheetShareSettings) };
    const metrics = calculateLogSheetMetrics(sheet.lines, sheet.route, { stationaryDistanceThresholdNm: motionStationaryThresholdNm });
    const revision = expectedRevision(sheet.revision);
    const source = existing.source === "shared" ? existing.source : sheet.source;
    const values = [
      sheet.title, sheet.status, source ?? null, sheet.verificationNote ?? null,
      sheet.scannerWarnings ? JSON.stringify(sheet.scannerWarnings) : null,
      scopedId(ownerId, sheet.boatId), JSON.stringify({}), JSON.stringify(sheet.route), sheet.remarks ?? "",
      JSON.stringify(sheet.technicalChecks), JSON.stringify(sheet.engineHourCounters ?? {}), sheet.imageId ?? sheet.image?.id ?? null,
      metrics.motorMiles, metrics.sailMiles, metrics.totalMiles, metrics.durationMinutes,
      metrics.motorHours, metrics.overallDurationMinutes, metrics.motionDurationMinutes,
      overallPrivacy(sheet.share), privacyFor(sheet.share?.masterData), privacyFor(sheet.share?.picture),
      privacyFor(sheet.share?.logLines), privacyFor(sheet.share?.metrics), privacyFor(sheet.share?.technicalLog),
      privacyFor(sheet.share?.skipper), privacyFor(sheet.share?.crew), privacyFor(sheet.share?.remarks), sheet.scannerWarningsDismissed ? 1 : 0,
      scopedId(ownerId, sheet.id), ownerId, revision,
    ];
    const columns = [
      "title", "status", "source", "verification_note", "scanner_warnings", "boat_id", "skipper", "route",
      "remarks", "technical_checks", "engine_hour_counters", "image_id",
      "motor_miles", "sail_miles", "total_miles", "duration_minutes", "motor_hours", "overall_duration_minutes", "motion_duration_minutes",
      "share_privacy", "share_master_data", "share_picture", "share_loglines", "share_metrics", "share_technical_log", "share_skipper", "share_crew", "share_remarks", "scanner_warnings_dismissed",
    ];
    const assignments = columns.map((column, index) => `${column} = ${this.db.placeholder(index + 1)}`).join(", ");
    const result = await this.db.query<{ revision: number }>(
      `update log_sheets set ${assignments}, revision = revision + 1, updated_at = ${this.now()} where id = ${this.db.placeholder(30)} and owner_id = ${this.db.placeholder(31)} and revision = ${this.db.placeholder(32)} returning revision`,
      values,
    );
    if (!result.rows.length) throw Object.assign(new Error("The log sheet was changed by another request."), { code: "revision_conflict" });
    return this.findById(sheet.id, ownerId);
  }

  async delete(id: string, ownerId: string, revision: number) {
    const result = await this.db.query<{ id: string }>(`delete from log_sheets where id = ${this.db.placeholder(1)} and owner_id = ${this.db.placeholder(2)} and revision = ${this.db.placeholder(3)} returning id`, [scopedId(ownerId, id), ownerId, expectedRevision(revision)]);
    if (!result.rows.length) throw Object.assign(new Error("The log sheet was changed by another request."), { code: "revision_conflict" });
  }

  async findSharedByScopedId(scopedSheetId: string) {
    return (await this.db.query<LogSheetRow>(`select log_sheets.*, stored_images.data as image_data, stored_images.mime_type as image_mime_type, stored_images.width as image_width, stored_images.height as image_height from log_sheets left join stored_images on stored_images.id = log_sheets.image_id and stored_images.owner_id = log_sheets.owner_id where log_sheets.id = ${this.db.placeholder(1)} and log_sheets.share_privacy <> 'private' and exists (select 1 from users where users.id = log_sheets.owner_id) limit 1`, [scopedSheetId])).rows[0];
  }

  async findSharedByUnscopedId(sheetId: string) {
    return (await this.db.query<LogSheetRow>(`select log_sheets.*, stored_images.data as image_data, stored_images.mime_type as image_mime_type, stored_images.width as image_width, stored_images.height as image_height from log_sheets left join stored_images on stored_images.id = log_sheets.image_id and stored_images.owner_id = log_sheets.owner_id where (log_sheets.id = ${this.db.placeholder(1)} or log_sheets.id like ${this.db.placeholder(2)}) and log_sheets.share_privacy <> 'private' and exists (select 1 from users where users.id = log_sheets.owner_id) limit 1`, [sheetId, `%:${sheetId}`])).rows[0];
  }

  async deleteAll(ownerId: string) {
    await this.db.query(`delete from log_sheets where owner_id = ${this.db.placeholder(1)}`, [ownerId]);
  }

  async insert(sheet: LogSheet, ownerId: string, motionStationaryThresholdNm = 0.1) {
    sheet = { ...sheet, share: normalizeLegacySharing(sheet.share ?? defaultLogSheetShareSettings) };
    const metrics = calculateLogSheetMetrics(sheet.lines, sheet.route, { stationaryDistanceThresholdNm: motionStationaryThresholdNm });
    const provenance = sheet.copyProvenance;
    await this.db.query(
      `insert into log_sheets (id, title, status, source, source_owner_id, source_owner_name, source_sheet_id, source_revision, copied_at, source_title, verification_note, scanner_warnings, boat_id, skipper, route, remarks, technical_checks, engine_hour_counters, image_id, owner_id, motor_miles, sail_miles, total_miles, duration_minutes, motor_hours, overall_duration_minutes, motion_duration_minutes, share_privacy, share_master_data, share_picture, share_loglines, share_metrics, share_technical_log, share_skipper, share_crew, share_remarks, scanner_warnings_dismissed) values (${this.values(37)})`,
      [scopedId(ownerId, sheet.id), sheet.title, sheet.status, sheet.source ?? null, provenance?.sourceOwnerId ?? null, provenance?.sourceOwnerName ?? null, provenance?.sourceSheetId ?? null, provenance?.sourceRevision ?? null, provenance?.copiedAt ?? null, provenance?.sourceTitle ?? null, sheet.verificationNote ?? null, sheet.scannerWarnings ? JSON.stringify(sheet.scannerWarnings) : null, scopedId(ownerId, sheet.boatId), JSON.stringify({}), JSON.stringify(sheet.route), sheet.remarks ?? "", JSON.stringify(sheet.technicalChecks), JSON.stringify(sheet.engineHourCounters ?? {}), sheet.imageId ?? sheet.image?.id ?? null, ownerId, metrics.motorMiles, metrics.sailMiles, metrics.totalMiles, metrics.durationMinutes, metrics.motorHours, metrics.overallDurationMinutes, metrics.motionDurationMinutes, overallPrivacy(sheet.share), privacyFor(sheet.share?.masterData), privacyFor(sheet.share?.picture), privacyFor(sheet.share?.logLines), privacyFor(sheet.share?.metrics), privacyFor(sheet.share?.technicalLog), privacyFor(sheet.share?.skipper), privacyFor(sheet.share?.crew), privacyFor(sheet.share?.remarks), sheet.scannerWarningsDismissed ? 1 : 0],
    );
    return this.findById(sheet.id, ownerId);
  }


  async updateMetrics(sheet: Pick<LogSheet, "id" | "route">, lines: LogLine[], ownerId: string, motionStationaryThresholdNm = 0.1) {
    const metrics = calculateLogSheetMetrics(lines, sheet.route, { stationaryDistanceThresholdNm: motionStationaryThresholdNm });
    await this.db.query(
      `update log_sheets set motor_miles = ${this.db.placeholder(1)}, sail_miles = ${this.db.placeholder(2)}, total_miles = ${this.db.placeholder(3)}, duration_minutes = ${this.db.placeholder(4)}, motor_hours = ${this.db.placeholder(5)}, overall_duration_minutes = ${this.db.placeholder(6)}, motion_duration_minutes = ${this.db.placeholder(7)} where id = ${this.db.placeholder(8)} and owner_id = ${this.db.placeholder(9)}`,
      [metrics.motorMiles, metrics.sailMiles, metrics.totalMiles, metrics.durationMinutes, metrics.motorHours, metrics.overallDurationMinutes, metrics.motionDurationMinutes, scopedId(ownerId, sheet.id), ownerId],
    );
  }

  async updateScannerWarnings(sheet: LogSheet, warnings: ScannerWarning[], ownerId: string) {
    const result = await this.db.query<{ revision: number }>(
      `update log_sheets set scanner_warnings = ${this.db.placeholder(1)}, revision = revision + 1, updated_at = ${this.now()} where id = ${this.db.placeholder(2)} and owner_id = ${this.db.placeholder(3)} and revision = ${this.db.placeholder(4)} returning revision`,
      [JSON.stringify(warnings), scopedId(ownerId, sheet.id), ownerId, expectedRevision(sheet.revision)],
    );
    if (!result.rows.length) throw Object.assign(new Error("The log sheet was changed by another request."), { code: "revision_conflict" });
  }

  static toLogbook(boatRows: BoatRow[], sheetRows: LogSheetRow[], crewRows: CrewMemberRow[], lineRows: LogLineRow[], crewProfileRows: CrewMemberRow[] = []): PersistedLogbook {
    const crewBySheet = groupBy(crewRows, (crew) => crew.sheet_id);
    const linesBySheet = groupBy(lineRows, (line) => line.sheet_id);
    const boats: Boat[] = boatRows.map((boat) => ({
      id: unscopedId(boat.id),
      ...concurrencyMetadata(boat),
      archived: Boolean(boat.archived),
      name: boat.name,
      type: boat.type,
      registration: boat.registration,
      flagState: boat.flag_state,
      homePort: boat.home_port,
      owner: boat.owner,
      dimensions: boat.dimensions,
      logfactor: Number(boat.logfactor) > 0 ? Number(boat.logfactor) : 1,
      ...(boat.manufacturer == null ? {} : { manufacturer: boat.manufacturer }),
      ...(boat.mmsi == null ? {} : { mmsi: boat.mmsi }),
      deviationTable: normalizeDeviationTable(parseJson<Boat["deviationTable"]>(boat.deviation_table ?? [])),
      ...(boat.engines?.length ? { engines: boat.engines } : {}),
      ...(boat.wind_drift_table == null ? {} : { windDriftTable: parseJson<NonNullable<Boat["windDriftTable"]>>(boat.wind_drift_table) }),
      ...(boat.image_id ? { imageId: boat.image_id } : {}),
      ...(imageFromRow(boat) ? { image: imageFromRow(boat) } : {}),
    }));
    const crewDetails = (crew: CrewMemberRow) => ({ ...(crew.date_of_birth === undefined ? {} : { dateOfBirth: crew.date_of_birth }), ...(crew.place_of_birth === undefined ? {} : { placeOfBirth: crew.place_of_birth }), ...(crew.gender === undefined ? {} : { gender: crew.gender }), ...(crew.identity_document_type === undefined ? {} : { identityDocumentType: crew.identity_document_type }), ...(crew.identity_document_number === undefined ? {} : { identityDocumentNumber: crew.identity_document_number }), ...(crew.identity_document_issuing_date === undefined ? {} : { identityDocumentIssuingDate: crew.identity_document_issuing_date }), ...(crew.identity_document_expiry_date === undefined ? {} : { identityDocumentExpiryDate: crew.identity_document_expiry_date }) });
    const crewMembers = crewProfileRows.map((crew) => ({ ...concurrencyMetadata(crew), id: unscopedId(crew.crew_member_id ?? crew.id), name: crew.name, ...crewDetails(crew), nationality: crew.nationality, role: crew.role, address: crew.address ?? "", certificate: crew.certificate ?? "", isPrimary: Boolean(crew.is_primary), ...(crew.image_id ? { imageId: crew.image_id } : {}), ...(imageFromRow(crew) ? { image: imageFromRow(crew) } : {}) }));
    const sheets: LogSheet[] = sheetRows.map((sheet) => ({
      ...mapStoredSheet(sheet),
      crew: (crewBySheet.get(sheet.id) ?? []).map(({ sheet_id, crew_member_id, sort_order, is_primary, embarkation_datetime, embarkation_position, disembarkation_datetime, disembarkation_position, image_data, image_mime_type, image_width, image_height, date_of_birth, place_of_birth, identity_document_type, identity_document_number, identity_document_issuing_date, identity_document_expiry_date, revision, created_at, updated_at, ...crew }) => ({ ...crew, ...concurrencyMetadata({ revision, created_at, updated_at }), ...(date_of_birth === undefined ? {} : { dateOfBirth: date_of_birth }), ...(place_of_birth === undefined ? {} : { placeOfBirth: place_of_birth }), ...(identity_document_type === undefined ? {} : { identityDocumentType: identity_document_type }), ...(identity_document_number === undefined ? {} : { identityDocumentNumber: identity_document_number }), ...(identity_document_issuing_date === undefined ? {} : { identityDocumentIssuingDate: identity_document_issuing_date }), ...(identity_document_expiry_date === undefined ? {} : { identityDocumentExpiryDate: identity_document_expiry_date }), id: unscopedId(crew_member_id), isPrimary: Boolean(is_primary), embarkationDateTime: embarkation_datetime, embarkationPosition: embarkation_position, disembarkationDateTime: disembarkation_datetime, disembarkationPosition: disembarkation_position, ...(crew.image_id ? { imageId: crew.image_id } : {}), ...(imageFromRow({ image_id: crew.image_id, image_data, image_mime_type, image_width, image_height }) ? { image: imageFromRow({ image_data, image_mime_type, image_width, image_height }) } : {}) })),
      lines: (linesBySheet.get(sheet.id) ?? []).map(({ course_field_sources, sheet_id, sort_order, weather_remark, log_nm, wind_direction, wind_strength, wind_unit, temperature_unit, waves, sea_unit, tide_unit, compass_course, magnetic_course, true_course, wind_drift, course_through_water, current_drift, course_over_ground, speed_kn, sail_miles, sail_note, motor_miles, engineHours, motor_note, revision: sheetLineRevision, created_at: sheetLineCreatedAt, updated_at: sheetLineUpdatedAt, ...line }) => ({
        ...line,
        ...concurrencyMetadata({ revision: sheetLineRevision, created_at: sheetLineCreatedAt, updated_at: sheetLineUpdatedAt }),
        barometer: nullableNumber(line.barometer),
        weatherRemark: weather_remark ?? "",
        temperature: nullableNumber(line.temperature),
        temperatureUnit: temperature_unit ?? "°C",
        logNm: nullableNumber(log_nm),
        windDirection: wind_direction,
        windStrength: nullableNumber(wind_strength),
        windUnit: wind_unit,
        waves: nullableNumber(waves),
        seaUnit: sea_unit,
        tideUnit: tide_unit,
        compassCourse: nullableNumber(compass_course),
        courseFieldSources: JSON.parse(course_field_sources),
        magneticCourse: nullableNumber(magnetic_course),
        trueCourse: nullableNumber(true_course),
        windDrift: nullableNumber(wind_drift),
        courseThroughWater: nullableNumber(course_through_water),
        currentDrift: nullableNumber(current_drift),
        courseOverGround: nullableNumber(course_over_ground),
        speedKn: nullableNumber(speed_kn),
        sailMiles: nullableNumber(sail_miles),
        sailNote: sail_note,
        motorMiles: nullableNumber(motor_miles),
        ...(Object.keys(engineHours ?? {}).length ? { engineHours } : {}),
        motorNote: motor_note,
      })),
    }));
    return { boats, crewMembers, sheets };
  }

  private values(count: number) {
    return Array.from({ length: count }, (_, index) => this.db.placeholder(index + 1)).join(", ");
  }
  private now() { return this.db.placeholder(1) === "$1" ? "current_timestamp" : "strftime('%Y-%m-%dT%H:%M:%fZ','now')"; }
}

function routeStart(sheet: LogSheetRow) {
  return parseJson<Partial<LogSheet["route"]>>(sheet.route)?.departed ?? "";
}

function parseJson<T>(value: unknown): T {
  return typeof value === "string" ? JSON.parse(value) as T : value as T;
}

function groupBy<T>(items: T[], keyFor: (item: T) => string) {
  return items.reduce((groups, item) => {
    const key = keyFor(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
    return groups;
  }, new Map<string, T[]>());
}

function mapStoredSheet(sheet: LogSheetRow): StoredLogSheet {
  return {
    id: unscopedId(sheet.id),
    ...concurrencyMetadata(sheet),
    title: sheet.title,
    status: sheet.status,
    ...(sheet.source ? { source: sheet.source } : {}),
    ...(sheet.source_owner_id && sheet.source_owner_name && sheet.source_sheet_id && sheet.source_revision != null && sheet.copied_at ? { copyProvenance: {
      sourceOwnerId: sheet.source_owner_id,
      sourceOwnerName: sheet.source_owner_name,
      sourceSheetId: sheet.source_sheet_id,
      sourceRevision: Number(sheet.source_revision),
      copiedAt: new Date(sheet.copied_at).toISOString(),
      ...(sheet.source_title ? { sourceTitle: sheet.source_title } : {}),
    } } : {}),
    ...(sheet.verification_note ? { verificationNote: sheet.verification_note } : {}),
    ...(sheet.scanner_warnings ? { scannerWarnings: parseJson<ScannerWarning[]>(sheet.scanner_warnings).filter(isActionableScannerWarning) } : {}),
    ...(sheet.scanner_warnings_dismissed ? { scannerWarningsDismissed: true } : {}),
    boatId: unscopedId(sheet.boat_id),
    route: parseJson<LogSheet["route"]>(sheet.route),
    remarks: typeof sheet.remarks === "string" ? normalizeSheetRemarks(sheet.remarks) : "",
    technicalChecks: parseJson<LogSheet["technicalChecks"]>(sheet.technical_checks),
    engineHourCounters: parseJson<NonNullable<LogSheet["engineHourCounters"]>>(sheet.engine_hour_counters ?? {}),
    ...(sheet.image_id ? { imageId: sheet.image_id } : {}),
    ...(imageFromRow(sheet) ? { image: imageFromRow(sheet) } : {}),
    metrics: {
      motorMiles: Number(sheet.motor_miles) || 0,
      sailMiles: Number(sheet.sail_miles) || 0,
      totalMiles: Number(sheet.total_miles) || 0,
      durationMinutes: sheet.duration_minutes == null ? null : Number(sheet.duration_minutes),
      motorHours: Number(sheet.motor_hours) || 0,
      overallDurationMinutes: sheet.overall_duration_minutes == null ? (sheet.duration_minutes == null ? null : Number(sheet.duration_minutes)) : Number(sheet.overall_duration_minutes),
      motionDurationMinutes: Number(sheet.motion_duration_minutes) || 0,
    },
    share: normalizeLegacySharing({
      masterData: privacyFromRow(sheet.share_master_data),
      picture: privacyFromRow(sheet.share_picture),
      logLines: privacyFromRow(sheet.share_loglines),
      metrics: privacyFromRow(sheet.share_metrics),
      technicalLog: privacyFromRow(sheet.share_technical_log),
      skipper: privacyFromRow(sheet.share_skipper),
      crew: privacyFromRow(sheet.share_crew),
      remarks: sheet.share_remarks ?? privacyFromRow(sheet.share_master_data),
    }),
  };
}

function normalizeSheetRemarks(value: string) {
  // Older versions stored an unused JSON array placeholder in this column.
  return value === "[]" ? "" : value;
}

function privacyFor(value: NonNullable<LogSheet["share"]>[keyof NonNullable<LogSheet["share"]>] | undefined) {
  return value ?? "private";
}

function overallPrivacy(share: LogSheet["share"]) {
  const settings = share ?? defaultLogSheetShareSettings;
  if (Object.values(settings).includes("public")) return "public";
  if (Object.values(settings).includes("registered")) return "registered";
  return "private";
}

function privacyFromRow(value: NonNullable<LogSheet["share"]>[keyof NonNullable<LogSheet["share"]>]) {
  return value;
}

function concurrencyMetadata(row: { revision?: number; created_at?: string | Date; updated_at?: string | Date }) {
  if (row.revision == null || row.created_at == null || row.updated_at == null) return {};
  return { revision: Number(row.revision), createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString() };
}
