import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { isOnboardingTaskId, type OnboardingTaskId } from "./onboarding/tasks";
import { getDatabase, writeLogbook } from "./logbook-store";
import { sendEmailVerificationEmail, sendPasswordResetEmail } from "./mailer";
import { normalizeStandardTechnicalCheckIds, STANDARD_TECHNICAL_CHECK_IDS, type StandardTechnicalCheckId } from "../domain/logbook/technical-log";
import { dateFormats, defaultDateFormat, defaultTimeFormat, timeFormats, type DateFormat, type TimeFormat } from "./date-time-format";
import { isSupportedCountryCode } from "./flags";
import { validateStoredImage } from "./validation/stored-image";
import { applyPasswordPolicy } from "./security/password-policy";

export type UserTheme = "light" | "dark" | "auto";
export type UserPreferences = {
  countryCode: string;
  language: "en" | "de" | "fr" | "it";
  dateFormat?: DateFormat;
  timeFormat?: TimeFormat;
  windUnit: "bft" | "kn" | "km/h" | "mp/h" | "m/s";
  waterHeightUnit: "m" | "ft";
  temperatureUnit: "°C" | "°F";
  coordinateFormat: "decimal" | "ddm" | "dms";
  distanceDisplayUnit: "off" | "m" | "km";
  defaultBoatId: string;
  defaultCrewMemberIds: string[];
  theme: UserTheme;
  isNavSlim: boolean;
  showCourseConversionTable: boolean;
  showAvatarOnPrint?: boolean;
  motionStationaryThresholdNm?: number;
  technicalLogTemplate?: string[];
  enabledStandardTechnicalChecks?: StandardTechnicalCheckId[];
};
export type AppUser = { id: string; name: string; email: string; sessionVersion?: number; emailVerified?: boolean; avatar?: string; hasUploadedAvatar?: boolean; groups: string[]; onboardingCompletedTasks: OnboardingTaskId[]; hasReadCompliance: boolean; demoSandboxExpiresAt?: string } & UserPreferences;
export type AdminUserListItem = AppUser;
export type DirectoryUserListItem = { id: string; username: string; avatar?: string; sailMiles: number; motorMiles: number; logbookSheets: number; boats: number };

type UserRow = Omit<AppUser, "avatar" | "hasUploadedAvatar" | "groups" | "onboardingCompletedTasks" | "hasReadCompliance" | "isNavSlim" | "countryCode" | "dateFormat" | "timeFormat" | "windUnit" | "waterHeightUnit" | "temperatureUnit" | "coordinateFormat" | "distanceDisplayUnit" | "defaultBoatId" | "defaultCrewMemberIds" | "showCourseConversionTable" | "showAvatarOnPrint" | "motionStationaryThresholdNm" | "technicalLogTemplate" | "enabledStandardTechnicalChecks" | "emailVerified"> & { avatar_data: string | null; avatar_mime_type: string | null; password_hash: string; onboarding_completed_tasks: string; country_code: string; date_format: string; time_format: string; wind_unit: string; water_height_unit: string; temperature_unit: string; coordinate_format: string; distance_display_unit: string; default_boat_id: string; default_crew_member_ids: string; nav_slim: number | boolean; has_read_compliance: number | boolean; show_course_conversion_table: number | boolean; show_avatar_on_print: number | boolean; motion_stationary_threshold_nm: number | string | null; technical_log_template: string; technical_log_standard_checks: string | null; email_verified_at: string | null; session_version: number | string };
type GroupRow = { user_id?: string; name: string };
type PasswordResetTokenRow = { id: string; user_id: string; token_hash: string; expires_at: string; used_at: string | null };
type EmailVerificationTokenRow = PasswordResetTokenRow;
type DirectoryUserRow = { id: string; username: string; email: string; avatar_data: string | null; avatar_mime_type: string | null; sail_miles: number | string | null; motor_miles: number | string | null; logbook_sheets: number | string | null; boats: number | string | null };

const USER_COLUMNS = "id, name, email, avatar_data, avatar_mime_type, password_hash, onboarding_completed_tasks, theme, nav_slim, has_read_compliance, country_code, language, date_format, time_format, wind_unit, water_height_unit, temperature_unit, coordinate_format, distance_display_unit, default_boat_id, default_crew_member_ids, show_course_conversion_table, show_avatar_on_print, motion_stationary_threshold_nm, technical_log_template, technical_log_standard_checks, email_verified_at, session_version";

export function gravatarAvatarUrl(email: string) {
  const emailHash = createHash("sha256").update(normalizeEmail(email)).digest("hex");
  return `https://secure.gravatar.com/avatar/${emailHash}?s=256&d=mp`;
}

function avatarFromRow(row: { email: string; avatar_data?: string | null; avatar_mime_type?: string | null }) {
  if (row.avatar_data && row.avatar_mime_type) {
    return `data:${row.avatar_mime_type};base64,${row.avatar_data}`;
  }
  return gravatarAvatarUrl(row.email);
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();
const passwordResetTokenHours = 1;
const emailVerificationTokenHours = 24;
const blockedNameTerms = ["admin", "ultilog", "support", "moderator", "fuck", "shit", "bitch", "asshole", "cunt", "nigger", "nazi"];

function normalizeName(name: string) {
  return name.trim().replace(/\s+/g, " ");
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function buildPasswordResetUrl(token: string) {
  return new URL(`/reset-password?token=${encodeURIComponent(token)}`, appBaseUrl()).toString();
}

function buildEmailVerificationUrl(token: string) {
  return new URL(`/verify-email?token=${encodeURIComponent(token)}`, appBaseUrl()).toString();
}

function appBaseUrl() {
  const configuredBaseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.VERCEL_BRANCH_URL || process.env.AUTH_URL || process.env.NEXTAUTH_URL || "http://localhost:3000";
  return withProtocol(configuredBaseUrl);
}

function withProtocol(url: string) {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

function normalizeGroupName(name: string) {
  return name.trim().toLowerCase().replace(/\s+/g, "-");
}

function normalizeGroups(groups: string[]) {
  return [...new Set(groups.map(normalizeGroupName).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function normalizeOnboardingCompletedTasks(tasks: unknown): OnboardingTaskId[] {
  if (!Array.isArray(tasks)) return [];
  return [...new Set(tasks.filter(isOnboardingTaskId))];
}

function parseOnboardingCompletedTasks(value: string | null | undefined): OnboardingTaskId[] {
  if (!value) return [];
  try {
    return normalizeOnboardingCompletedTasks(JSON.parse(value));
  } catch {
    return [];
  }
}

function serializeOnboardingCompletedTasks(tasks: unknown) {
  return JSON.stringify(normalizeOnboardingCompletedTasks(tasks));
}

function normalizeTheme(theme: unknown): UserTheme {
  return theme === "dark" || theme === "auto" ? theme : "light";
}

function normalizeBooleanFlag(value: unknown) {
  return value === true || value === 1;
}

function normalizeStringList(value: unknown): string[] {
  if (Array.isArray(value)) return [...new Set(value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean))];
  if (typeof value !== "string" || !value) return [];
  try {
    return normalizeStringList(JSON.parse(value));
  } catch {
    return [];
  }
}

function normalizeStoredStandardTechnicalChecks(value: string | null): StandardTechnicalCheckId[] {
  if (value === null) return [...STANDARD_TECHNICAL_CHECK_IDS];
  try {
    return normalizeStandardTechnicalCheckIds(value ? JSON.parse(value) : [], []);
  } catch {
    return [...STANDARD_TECHNICAL_CHECK_IDS];
  }
}

function normalizeCountryCode(value: unknown) {
  if (typeof value !== "string") return "";
  const countryCode = value.trim().toUpperCase();
  if (!countryCode) return "";
  if (!isSupportedCountryCode(countryCode)) throw new Error("Country code must be a supported ISO country code.");
  return countryCode;
}

function normalizeEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T, label: string, strict = false): T {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) return value as T;
  if (strict) throw new Error(`${label} is not supported.`);
  return fallback;
}

function normalizeUserPreferences(input: Partial<Record<keyof UserPreferences, unknown>>, current?: UserRow, strict = false): UserPreferences {
  const currentUser = current ? toAppUser(current, []) : undefined;
  return {
    countryCode: input.countryCode === undefined ? currentUser?.countryCode ?? "" : normalizeCountryCode(input.countryCode),
    language: normalizeEnum(input.language, ["en", "de", "fr", "it"] as const, currentUser?.language ?? "en", "Language", strict),
    dateFormat: normalizeEnum(input.dateFormat, dateFormats, currentUser?.dateFormat ?? defaultDateFormat, "Date format", strict),
    timeFormat: normalizeEnum(input.timeFormat, timeFormats, currentUser?.timeFormat ?? defaultTimeFormat, "Time format", strict),
    windUnit: normalizeEnum(input.windUnit, ["bft", "kn", "km/h", "mp/h", "m/s"] as const, currentUser?.windUnit ?? "bft", "Wind unit", strict),
    waterHeightUnit: normalizeEnum(input.waterHeightUnit, ["m", "ft"] as const, currentUser?.waterHeightUnit ?? "m", "Water height unit", strict),
    temperatureUnit: normalizeEnum(input.temperatureUnit, ["°C", "°F"] as const, currentUser?.temperatureUnit ?? "°C", "Temperature unit", strict),
    coordinateFormat: normalizeEnum(input.coordinateFormat, ["decimal", "ddm", "dms"] as const, currentUser?.coordinateFormat ?? "decimal", "Coordinate format", strict),
    distanceDisplayUnit: normalizeEnum(input.distanceDisplayUnit, ["off", "m", "km"] as const, currentUser?.distanceDisplayUnit ?? "off", "Distance display unit", strict),
    defaultBoatId: typeof input.defaultBoatId === "string" ? input.defaultBoatId.trim() : currentUser?.defaultBoatId ?? "",
    defaultCrewMemberIds: input.defaultCrewMemberIds === undefined ? currentUser?.defaultCrewMemberIds ?? [] : normalizeStringList(input.defaultCrewMemberIds),
    theme: normalizeEnum(input.theme, ["light", "dark", "auto"] as const, currentUser?.theme ?? "light", "Theme", strict),
    isNavSlim: input.isNavSlim === undefined ? currentUser?.isNavSlim ?? false : Boolean(input.isNavSlim),
    showCourseConversionTable: input.showCourseConversionTable === undefined ? currentUser?.showCourseConversionTable ?? true : Boolean(input.showCourseConversionTable),
    showAvatarOnPrint: input.showAvatarOnPrint === undefined ? currentUser?.showAvatarOnPrint ?? true : Boolean(input.showAvatarOnPrint),
    motionStationaryThresholdNm: normalizeNonNegativeNumber(input.motionStationaryThresholdNm, currentUser?.motionStationaryThresholdNm ?? 0.1, "Motion threshold", strict),
    technicalLogTemplate: input.technicalLogTemplate === undefined ? currentUser?.technicalLogTemplate ?? [] : normalizeStringList(input.technicalLogTemplate),
    enabledStandardTechnicalChecks: input.enabledStandardTechnicalChecks === undefined ? currentUser?.enabledStandardTechnicalChecks ?? [...STANDARD_TECHNICAL_CHECK_IDS] : normalizeStandardTechnicalCheckIds(input.enabledStandardTechnicalChecks, []),
  };
}

function normalizeNonNegativeNumber(value: unknown, fallback: number, label: string, strict = false) {
  if (value === undefined || value === null || value === "") return fallback;
  const number = Number(value);
  if (Number.isFinite(number) && number >= 0) return number;
  if (strict) throw new Error(`${label} must be a non-negative number.`);
  return fallback;
}

function toAppUser(user: UserRow, groups: string[]): AppUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: Boolean(user.email_verified_at),
    sessionVersion: Number(user.session_version) || 0,
    avatar: avatarFromRow(user),
    hasUploadedAvatar: Boolean(user.avatar_data && user.avatar_mime_type),
    groups,
    onboardingCompletedTasks: parseOnboardingCompletedTasks(user.onboarding_completed_tasks),
    theme: normalizeTheme(user.theme),
    isNavSlim: normalizeBooleanFlag(user.nav_slim),
    hasReadCompliance: normalizeBooleanFlag(user.has_read_compliance),
    countryCode: user.country_code ?? "",
    language: normalizeEnum(user.language, ["en", "de", "fr", "it"] as const, "en", "Language"),
    dateFormat: normalizeEnum(user.date_format, dateFormats, defaultDateFormat, "Date format"),
    timeFormat: normalizeEnum(user.time_format, timeFormats, defaultTimeFormat, "Time format"),
    windUnit: normalizeEnum(user.wind_unit, ["bft", "kn", "km/h", "mp/h", "m/s"] as const, "bft", "Wind unit"),
    waterHeightUnit: normalizeEnum(user.water_height_unit, ["m", "ft"] as const, "m", "Water height unit"),
    temperatureUnit: normalizeEnum(user.temperature_unit, ["°C", "°F"] as const, "°C", "Temperature unit"),
    coordinateFormat: normalizeEnum(user.coordinate_format, ["decimal", "ddm", "dms"] as const, "decimal", "Coordinate format"),
    distanceDisplayUnit: normalizeEnum(user.distance_display_unit, ["off", "m", "km"] as const, "off", "Distance display unit"),
    defaultBoatId: user.default_boat_id ?? "",
    defaultCrewMemberIds: normalizeStringList(user.default_crew_member_ids),
    showCourseConversionTable: normalizeBooleanFlag(user.show_course_conversion_table ?? true),
    showAvatarOnPrint: normalizeBooleanFlag(user.show_avatar_on_print ?? true),
    motionStationaryThresholdNm: normalizeNonNegativeNumber(user.motion_stationary_threshold_nm, 0.1, "Motion threshold"),
    technicalLogTemplate: normalizeStringList(user.technical_log_template),
    enabledStandardTechnicalChecks: normalizeStoredStandardTechnicalChecks(user.technical_log_standard_checks),
  };
}

function assertAllowedName(name: string) {
  if (name.length < 2) throw new Error("Name must be at least 2 characters.");
  if (name.length > 80) throw new Error("Name must be 80 characters or less.");
  if (!/^[\p{L}\p{M}0-9 .'-]+$/u.test(name)) throw new Error("Name can only contain letters, numbers, spaces, dots, apostrophes, and hyphens.");
  const folded = name.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (blockedNameTerms.some((term) => folded.includes(term))) throw new Error("Choose a different display name.");
}

function assertAllowedGroupName(name: string) {
  if (name.length < 1) throw new Error("Group names cannot be empty.");
  if (name.length > 40) throw new Error("Group names must be 40 characters or less.");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error("Group names may only contain lowercase letters, numbers, and hyphens.");
}

// These are manually assigned, non-expiring groups. Derived access such as a
// subscription or trial belongs in its own store and is combined by the
// authorization layer rather than written to user_groups.
async function manualGroupsForUser(userId: string) {
  const db = getDatabase();
  await db.migrate();
  const result = await db.query<GroupRow>(`select name from user_groups where user_id = ${db.placeholder(1)} order by name`, [userId]);
  return result.rows.map((row) => row.name);
}

async function withGroups(user: UserRow | undefined): Promise<AppUser | undefined> {
  if (!user) return undefined;
  return toAppUser(user, await manualGroupsForUser(user.id));
}

async function findUserByName(name: string) {
  const db = getDatabase();
  await db.migrate();
  const result = await db.query<UserRow>(`select ${USER_COLUMNS} from users where lower(name) = lower(${db.placeholder(1)})`, [normalizeName(name)]);
  return result.rows[0];
}

export async function findUserByEmail(email: string) {
  const db = getDatabase();
  await db.migrate();
  const result = await db.query<UserRow>(`select ${USER_COLUMNS} from users where email = ${db.placeholder(1)}`, [normalizeEmail(email)]);
  return withGroups(result.rows[0]);
}

export async function getUserSessionVersion(userId: string): Promise<number | undefined> {
  const db = getDatabase();
  await db.migrate();
  const row = (await db.query<{ session_version: number | string }>(
    `select session_version from users where id = ${db.placeholder(1)}`,
    [userId],
  )).rows[0];
  return row ? Number(row.session_version) || 0 : undefined;
}

export async function findUserById(userId: string) {
  const db = getDatabase();
  await db.migrate();
  const result = await db.query<UserRow>(`select ${USER_COLUMNS} from users where id = ${db.placeholder(1)}`, [userId]);
  return withGroups(result.rows[0]);
}

export async function updateUserAvatar(userId: string, input: { data: string; mimeType: string }) {
  validateStoredImage({ ...input, width: 1, height: 1 });
  const db = getDatabase();
  await db.migrate();
  await db.query(`update users set avatar_data = ${db.placeholder(1)}, avatar_mime_type = ${db.placeholder(2)} where id = ${db.placeholder(3)}`, [input.data, input.mimeType, userId]);
  return `data:${input.mimeType};base64,${input.data}`;
}

export async function removeUserAvatar(userId: string) {
  const db = getDatabase();
  await db.migrate();
  await db.query(`update users set avatar_data = null, avatar_mime_type = null where id = ${db.placeholder(1)}`, [userId]);
  const user = await findUserById(userId);
  if (!user) throw new Error("User not found.");
  return user.avatar;
}

async function findUserRowByEmail(email: string) {
  const db = getDatabase();
  await db.migrate();
  const result = await db.query<UserRow>(`select ${USER_COLUMNS} from users where email = ${db.placeholder(1)}`, [normalizeEmail(email)]);
  return result.rows[0];
}

export async function validateUser(email: string, password: string): Promise<AppUser | null> {
  const user = await findUserRowByEmail(email);
  if (!user?.password_hash) return null;
  // New passwords are stored in NFC; normalize login input to the same form.
  const isValid = await bcrypt.compare(password.normalize("NFC"), user.password_hash);
  if (!isValid) return null;
  if (!user.email_verified_at) await sendEmailVerificationIfNeeded(user);
  return toAppUser(user, await manualGroupsForUser(user.id));
}

/** Verifies a password for a sensitive action without exposing the stored hash. */
export async function verifyUserPassword(userId: string, password: string): Promise<boolean> {
  const db = getDatabase();
  await db.migrate();
  const result = await db.query<Pick<UserRow, "password_hash">>(
    `select password_hash from users where id = ${db.placeholder(1)}`,
    [userId],
  );
  const passwordHash = result.rows[0]?.password_hash;
  return Boolean(passwordHash) && bcrypt.compare(password.normalize("NFC"), passwordHash);
}

export function isAdminUser(user?: { groups?: string[] } | null) {
  return user?.groups?.includes("admin") ?? false;
}

export async function userHasGroup(userId: string, group: string) {
  return (await manualGroupsForUser(userId)).includes(normalizeGroupName(group));
}

export async function registerUser(input: { name: string; email: string; password: string }): Promise<AppUser> {
  const name = normalizeName(input.name);
  const email = normalizeEmail(input.email);
  assertAllowedName(name);
  if (!email.includes("@")) throw new Error("Enter a valid email address.");
  const password = applyPasswordPolicy(input.password);
  if (await findUserByEmail(email)) throw new Error("An account with this email already exists.");
  if (await findUserByName(name)) throw new Error("An account with this name already exists.");

  const user: AppUser = { id: randomUUID(), name, email, sessionVersion: 0, emailVerified: false, hasUploadedAvatar: false, groups: [], onboardingCompletedTasks: [], hasReadCompliance: false, ...normalizeUserPreferences({}) };
  const passwordHash = await bcrypt.hash(password, 10);
  const db = getDatabase();
  await db.query(
    `insert into users (id, name, email, password_hash) values (${db.placeholder(1)}, ${db.placeholder(2)}, ${db.placeholder(3)}, ${db.placeholder(4)})`,
    [user.id, user.name, user.email, passwordHash],
  );
  await sendEmailVerification(user.id);
  await writeLogbook({ boats: [], crewMembers: [{ id: "me", name: user.name, nationality: "", role: "", address: "", certificate: "", isPrimary: true }], sheets: [] }, user.id);
  return user;
}

export async function updateUserEmail(userId: string, input: { email: string; currentPassword: string }): Promise<AppUser> {
  const email = normalizeEmail(input.email);
  if (!email.includes("@")) throw new Error("Enter a valid email address.");
  const db = getDatabase();
  await db.migrate();
  const current = (await db.query<UserRow>(`select ${USER_COLUMNS} from users where id = ${db.placeholder(1)}`, [userId])).rows[0];
  if (!current) throw new Error("User not found.");
  if (!await bcrypt.compare(input.currentPassword, current.password_hash)) throw new Error("Current password is incorrect.");
  const existing = await findUserByEmail(email);
  if (existing && existing.id !== userId) throw new Error("An account with this email already exists.");
  await db.query(`update users set email = ${db.placeholder(1)}, email_verified_at = null where id = ${db.placeholder(2)}`, [email, userId]);
  await sendEmailVerification(userId);
  return toAppUser({ ...current, email, email_verified_at: null }, await manualGroupsForUser(userId));
}

export async function updateUserPassword(userId: string, input: { currentPassword: string; newPassword: string }): Promise<void> {
  const newPassword = applyPasswordPolicy(input.newPassword);
  const db = getDatabase();
  await db.migrate();
  const current = (await db.query<UserRow>(`select ${USER_COLUMNS} from users where id = ${db.placeholder(1)}`, [userId])).rows[0];
  if (!current) throw new Error("User not found.");
  if (!await bcrypt.compare(input.currentPassword, current.password_hash)) throw new Error("Current password is incorrect.");
  const passwordHash = await bcrypt.hash(newPassword, 10);
  await db.query(`update users set password_hash = ${db.placeholder(1)}, session_version = session_version + 1 where id = ${db.placeholder(2)}`, [passwordHash, userId]);
}

export async function requestPasswordReset(emailInput: string): Promise<void> {
  const email = normalizeEmail(emailInput);
  const db = getDatabase();
  await db.migrate();
  const current = (await db.query<UserRow>(`select ${USER_COLUMNS} from users where email = ${db.placeholder(1)}`, [email])).rows[0];
  if (!current?.email_verified_at) return;

  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + passwordResetTokenHours * 60 * 60 * 1000).toISOString();
  await db.query(
    `insert into password_reset_tokens (id, user_id, token_hash, expires_at) values (${db.placeholder(1)}, ${db.placeholder(2)}, ${db.placeholder(3)}, ${db.placeholder(4)})`,
    [randomUUID(), current.id, tokenHash, expiresAt],
  );
  await sendPasswordResetEmail({ to: current.email, resetUrl: buildPasswordResetUrl(token), locale: current.language });
}

async function sendEmailVerificationIfNeeded(user: UserRow): Promise<void> {
  if (user.email_verified_at) return;
  const db = getDatabase();
  await db.migrate();
  const activeToken = (await db.query<EmailVerificationTokenRow>(
    `select id, user_id, token_hash, expires_at, used_at from email_verification_tokens where user_id = ${db.placeholder(1)} and used_at is null and expires_at > ${db.placeholder(2)} order by expires_at desc`,
    [user.id, new Date().toISOString()],
  )).rows[0];
  if (activeToken) return;
  await sendEmailVerification(user.id);
}

async function sendEmailVerification(userId: string): Promise<void> {
  const db = getDatabase();
  await db.migrate();
  const current = (await db.query<UserRow>(`select ${USER_COLUMNS} from users where id = ${db.placeholder(1)}`, [userId])).rows[0];
  if (!current) throw new Error("User not found.");

  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + emailVerificationTokenHours * 60 * 60 * 1000).toISOString();
  await db.query(
    `insert into email_verification_tokens (id, user_id, token_hash, expires_at) values (${db.placeholder(1)}, ${db.placeholder(2)}, ${db.placeholder(3)}, ${db.placeholder(4)})`,
    [randomUUID(), current.id, tokenHash, expiresAt],
  );
  await sendEmailVerificationEmail({ to: current.email, verificationUrl: buildEmailVerificationUrl(token), locale: current.language });
}

export async function verifyEmailWithToken(token: string): Promise<void> {
  const db = getDatabase();
  await db.migrate();
  const tokenHash = hashToken(token.trim());
  const verificationToken = (await db.query<EmailVerificationTokenRow>(
    `select id, user_id, token_hash, expires_at, used_at from email_verification_tokens where token_hash = ${db.placeholder(1)}`,
    [tokenHash],
  )).rows[0];
  if (!verificationToken || verificationToken.used_at) throw new Error("This email verification link is invalid or has already been used.");
  if (new Date(verificationToken.expires_at).getTime() <= Date.now()) throw new Error("This email verification link has expired.");

  const verifiedAt = new Date().toISOString();
  await db.query(`update users set email_verified_at = ${db.placeholder(1)} where id = ${db.placeholder(2)}`, [verifiedAt, verificationToken.user_id]);
  await db.query(`update email_verification_tokens set used_at = ${db.placeholder(1)} where id = ${db.placeholder(2)}`, [verifiedAt, verificationToken.id]);
}

export async function requestEmailVerification(emailInput: string): Promise<void> {
  const email = normalizeEmail(emailInput);
  const current = await findUserRowByEmail(email);
  if (!current || current.email_verified_at) return;
  await sendEmailVerification(current.id);
}

export async function resetPasswordWithToken(token: string, newPassword: string): Promise<void> {
  const normalizedPassword = applyPasswordPolicy(newPassword);
  const db = getDatabase();
  await db.migrate();
  const tokenHash = hashToken(token.trim());
  const passwordHash = await bcrypt.hash(normalizedPassword, 10);
  await db.transaction(async (transaction) => {
    const now = new Date().toISOString();
    const resetToken = (await transaction.query<PasswordResetTokenRow>(
      `select id, user_id, token_hash, expires_at, used_at from password_reset_tokens where token_hash = ${transaction.placeholder(1)}`,
      [tokenHash],
    )).rows[0];
    if (!resetToken || resetToken.used_at) throw new Error("This password reset link is invalid or has already been used.");
    if (new Date(resetToken.expires_at).getTime() <= new Date(now).getTime()) throw new Error("This password reset link has expired.");

    const claimed = await transaction.query<{ user_id: string }>(
      `update password_reset_tokens set used_at = ${transaction.placeholder(1)} where id = ${transaction.placeholder(2)} and used_at is null and expires_at > ${transaction.placeholder(3)} returning user_id`,
      [now, resetToken.id, now],
    );
    if (claimed.rows.length !== 1) throw new Error("This password reset link is invalid, expired, or has already been used.");
    await transaction.query(
      `update users set password_hash = ${transaction.placeholder(1)}, session_version = session_version + 1 where id = ${transaction.placeholder(2)}`,
      [passwordHash, claimed.rows[0].user_id],
    );
  });
}

export async function updateUserName(userId: string, input: { name: string; currentPassword: string }): Promise<AppUser> {
  const name = normalizeName(input.name);
  assertAllowedName(name);
  const db = getDatabase();
  await db.migrate();
  const current = (await db.query<UserRow>(`select ${USER_COLUMNS} from users where id = ${db.placeholder(1)}`, [userId])).rows[0];
  if (!current) throw new Error("User not found.");
  if (!await bcrypt.compare(input.currentPassword, current.password_hash)) throw new Error("Current password is incorrect.");
  const existing = await findUserByName(name);
  if (existing && existing.id !== userId) throw new Error("An account with this name already exists.");
  await db.query(`update users set name = ${db.placeholder(1)} where id = ${db.placeholder(2)}`, [name, userId]);
  return toAppUser({ ...current, name }, await manualGroupsForUser(userId));
}

export async function deleteUserAccount(userId: string, input: { currentPassword: string }): Promise<void> {
  await deleteAccount(userId, async (user) => {
    if (!await bcrypt.compare(input.currentPassword, user.password_hash)) throw new Error("Current password is incorrect.");
  });
}

export async function deleteUserAccountAsAdmin(userId: string, confirmationName: string): Promise<void> {
  await deleteAccount(userId, (user) => {
    if (confirmationName !== user.name) throw new Error("Type the username to confirm account deletion.");
  });
}

async function deleteAccount(userId: string, confirm: (user: UserRow) => void | Promise<void>): Promise<void> {
  const db = getDatabase();
  await db.migrate();
  await db.transaction(async (transaction) => {
    const current = (await transaction.query<UserRow>(`select ${USER_COLUMNS} from users where id = ${transaction.placeholder(1)}`, [userId])).rows[0];
    if (!current) throw new Error("User not found.");
    await confirm(current);
    // Remove image references before deleting the user cascades to stored images.
    const owner = transaction.placeholder(1);
    await transaction.query(`delete from log_sheets where owner_id = ${owner}`, [userId]);
    await transaction.query(`delete from crew_members where owner_id = ${owner}`, [userId]);
    await transaction.query(`delete from boats where owner_id = ${owner}`, [userId]);
    await transaction.query(`delete from users where id = ${owner}`, [userId]);
  });
}

export async function listUsersForAdmin(): Promise<AdminUserListItem[]> {
  const db = getDatabase();
  await db.migrate();
  const users = (await db.query<UserRow>(`select ${USER_COLUMNS} from users order by lower(name), lower(email)`)).rows;
  const groupRows = (await db.query<GroupRow>("select user_id, name from user_groups order by name")).rows;
  return users.map((user) => toAppUser(user, groupRows.filter((group) => group.user_id === user.id).map((group) => group.name)));
}

export async function listUsersForDirectory(): Promise<DirectoryUserListItem[]> {
  const db = getDatabase();
  await db.migrate();
  const rows = (await db.query<DirectoryUserRow>(`
    select
      users.id,
      users.name as username, users.email, users.avatar_data, users.avatar_mime_type,
      coalesce(sheet_totals.sail_miles, 0) as sail_miles,
      coalesce(sheet_totals.motor_miles, 0) as motor_miles,
      coalesce(sheet_totals.logbook_sheets, 0) as logbook_sheets,
      coalesce(boat_totals.boats, 0) as boats
    from users
    left join (
      select owner_id, sum(sail_miles) as sail_miles, sum(motor_miles) as motor_miles, count(*) as logbook_sheets
      from log_sheets
      group by owner_id
    ) sheet_totals on sheet_totals.owner_id = users.id
    left join (
      select owner_id, count(*) as boats
      from boats
      group by owner_id
    ) boat_totals on boat_totals.owner_id = users.id
    where not exists (select 1 from demo_sandboxes where demo_sandboxes.user_id = users.id)
    order by lower(users.name)
  `)).rows;
  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    avatar: avatarFromRow(row),
    sailMiles: Number(row.sail_miles) || 0,
    motorMiles: Number(row.motor_miles) || 0,
    logbookSheets: Number(row.logbook_sheets) || 0,
    boats: Number(row.boats) || 0,
  }));
}

export async function listKnownGroups(): Promise<string[]> {
  const db = getDatabase();
  await db.migrate();
  const result = await db.query<GroupRow>("select distinct name from user_groups order by name");
  return result.rows.map((row) => row.name);
}

export async function updateUserGroups(userId: string, groups: string[]): Promise<AppUser> {
  const db = getDatabase();
  await db.migrate();
  const current = (await db.query<UserRow>(`select ${USER_COLUMNS} from users where id = ${db.placeholder(1)}`, [userId])).rows[0];
  if (!current) throw new Error("User not found.");
  const normalizedGroups = normalizeGroups(groups);
  normalizedGroups.forEach(assertAllowedGroupName);
  await db.query(`delete from user_groups where user_id = ${db.placeholder(1)}`, [userId]);
  for (const group of normalizedGroups) {
    await db.query(`insert into user_groups (user_id, name) values (${db.placeholder(1)}, ${db.placeholder(2)})`, [userId, group]);
  }
  return toAppUser(current, normalizedGroups);
}

export async function updateUserOnboardingCompletedTasks(userId: string, tasks: unknown): Promise<AppUser> {
  const db = getDatabase();
  await db.migrate();
  const current = (await db.query<UserRow>(`select ${USER_COLUMNS} from users where id = ${db.placeholder(1)}`, [userId])).rows[0];
  if (!current) throw new Error("User not found.");
  const onboardingCompletedTasks = normalizeOnboardingCompletedTasks(tasks);
  await db.query(`update users set onboarding_completed_tasks = ${db.placeholder(1)} where id = ${db.placeholder(2)}`, [serializeOnboardingCompletedTasks(onboardingCompletedTasks), userId]);
  return {
    ...toAppUser(current, await manualGroupsForUser(userId)),
    onboardingCompletedTasks,
  };
}

export async function updateUserViewPreferences(userId: string, input: Partial<Record<keyof UserPreferences, unknown>>): Promise<AppUser> {
  const db = getDatabase();
  await db.migrate();
  const current = (await db.query<UserRow>(`select ${USER_COLUMNS} from users where id = ${db.placeholder(1)}`, [userId])).rows[0];
  if (!current) throw new Error("User not found.");
  const preferences = normalizeUserPreferences(input, current, true);
  await db.query(
    `update users set country_code = ${db.placeholder(1)}, language = ${db.placeholder(2)}, date_format = ${db.placeholder(3)}, time_format = ${db.placeholder(4)}, wind_unit = ${db.placeholder(5)}, water_height_unit = ${db.placeholder(6)}, temperature_unit = ${db.placeholder(7)}, coordinate_format = ${db.placeholder(8)}, distance_display_unit = ${db.placeholder(9)}, default_boat_id = ${db.placeholder(10)}, default_crew_member_ids = ${db.placeholder(11)}, theme = ${db.placeholder(12)}, nav_slim = ${db.placeholder(13)}, show_course_conversion_table = ${db.placeholder(14)}, motion_stationary_threshold_nm = ${db.placeholder(15)}, show_avatar_on_print = ${db.placeholder(16)}, technical_log_template = ${db.placeholder(17)}, technical_log_standard_checks = ${db.placeholder(18)} where id = ${db.placeholder(19)}`,
    [preferences.countryCode, preferences.language, preferences.dateFormat, preferences.timeFormat, preferences.windUnit, preferences.waterHeightUnit, preferences.temperatureUnit, preferences.coordinateFormat, preferences.distanceDisplayUnit, preferences.defaultBoatId, JSON.stringify(preferences.defaultCrewMemberIds), preferences.theme, preferences.isNavSlim ? 1 : 0, preferences.showCourseConversionTable ? 1 : 0, preferences.motionStationaryThresholdNm, preferences.showAvatarOnPrint ? 1 : 0, JSON.stringify(preferences.technicalLogTemplate), JSON.stringify(preferences.enabledStandardTechnicalChecks), userId],
  );
  return {
    ...toAppUser(current, await manualGroupsForUser(userId)),
    ...preferences,
  };
}

export async function updateUserComplianceRead(userId: string): Promise<AppUser> {
  const db = getDatabase();
  await db.migrate();
  const current = (await db.query<UserRow>(`select ${USER_COLUMNS} from users where id = ${db.placeholder(1)}`, [userId])).rows[0];
  if (!current) throw new Error("User not found.");
  await db.query(`update users set has_read_compliance = ${db.placeholder(1)} where id = ${db.placeholder(2)}`, [1, userId]);
  return {
    ...toAppUser(current, await manualGroupsForUser(userId)),
    hasReadCompliance: true,
  };
}
