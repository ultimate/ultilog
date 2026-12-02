"use client";

import Image from "next/image";

import { TurnsPage } from "./logbook/pages/TurnsPage";
import { turnPortions } from "../domain/logbook/turns";
import { emptyTurnState, type TurnAction, type TurnState } from "../models/turn";
import { SaveButton, SavingContext, usePendingSaves } from "./logbook/SaveButton";
import { recalculateLogLineCourses, logLineInputKey } from "../domain/log-lines/log-line-editor";

import { OPEN_METEO_CREDIT } from "../domain/meteo/attribution";

import { mergeScannerWarningState } from "./logbook/scanner-warning-state";
import { isActionableScannerWarning } from "../lib/logbook-scanner/actionable-warning";
import { updateScannerWarnings } from "../lib/logbook-scanner/update-warnings";
import { PreferenceDateTimeInput } from "./logbook/PreferenceDateTimeInput";
import { formatEngineHours } from "../lib/log-input";
import { hasRequiredLogLineFields } from "../domain/log-lines/required-fields";
import type { SheetOverviewState } from "./logbook/pages/LogbookListPage";

import { NotificationBanner } from "./NotificationBanner";
import { ModalLayer } from "./logbook/ModalLayer";
import type { TechnicalLogDraft } from "../models/logbook-forms";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState, type MouseEventHandler } from "react";
import { signOut } from "next-auth/react";
import { usePathname, useRouter } from "next/navigation";
import {
  normalizeDeviationTable,
  normalizeWindDriftTable,
  type Boat,
  type BoatType,
  type BoatForm,
  type CrewForm,
  type CrewMember,
  type LineForm,
  type LogLine,
  type LogSheet,
  type LogSheetShareSettings,
  type PersistedLogbook,
  type SheetForm,
} from "../models/logbook";
import { createTechnicalChecks } from "../domain/logbook/technical-log";
import {
  boatToForm,
  crewToForm,
  defaultBoatForm,
  defaultCrewForm,
  defaultLineForm,
  defaultLogbook,
  defaultSheetForm,
  emptyBoat,
  emptySheet,
  lineToForm,
  sheetToForm,
} from "./logbook/forms";
import {
  createId,
  modulePath,
  deleteLogbookEntity,
  persistBoat,
  persistCrewMember,
  persistSheet,
  persistLogLine,
  deleteLogLine as persistDeleteLogLine,
  reorderLogLines,
  routeFromPathname,
  mutationErrorDetail,
} from "./logbook/persistence";
import { mergeMutationResult } from "./logbook/mutation-merge";
import { LineMutationQueue } from "./logbook/line-mutation-queue";
import {
  dateTimeLocalFromParts,
  dateTimeLocalFromStamp,
  isoDateTimeWithTimezone,
  routeStamp,
  routeStampFromDateTimeLocal,
  splitDateTimeLocal,
  timeZoneOffsetOptions,
  timezoneOffsetFromStamp,
} from "./logbook/date-utils";
import { ManagerShell } from "./managers/ManagerShell";
import { courseConversionColumns } from "../domain/nautical/course-conversion";
import { calculateLogSheetMetrics, formatLogSheetDuration } from "../domain/logbook/sheet-metrics";
import { calculateLogbookStatistics } from "../domain/logbook/logbook-statistics";
import { activeBoats } from "../domain/boats/boat-policy";
import { readScannerUploadResponse } from "../lib/logbook-scanner/upload-response";
import { lineFormToLogLine } from "../domain/log-lines/log-line-form";
import { sortLogLinesByTime } from "../domain/log-lines/log-line-order";
import { calculateSmartNavigationFields, calculateTrackedMotionFields, previousSheetLogMiles, type TimedCoordinate } from "../domain/log-lines/smart-line";
import type { MeteoLogLineAutofill, MeteoSourceRemarkPart } from "../domain/meteo";
import { ModuleTabs, type ActiveView } from "../templates/ModuleTabs";
import { ChangelogPage } from "../templates/ChangelogPage";
import { useI18n, type TranslationKey } from "../lib/i18n";
import { PasswordField } from "./PasswordField";
import { CompliancePage } from "./logbook/pages/CompliancePage";
import { LogbookListPage } from "./logbook/pages/LogbookListPage";
import { UserListPage } from "./logbook/pages/UserListPage";
import { LogbookDetailsPage } from "./logbook/pages/LogbookDetailsPage";
import { LogSheetPrintView } from "./logbook/LogSheetPrintView";
import { BoatManagerPage } from "./logbook/pages/BoatManagerPage";
import { DashboardPage } from "./logbook/pages/DashboardPage";
import { CrewManagerPage } from "./logbook/pages/CrewManagerPage";
import { ProfilePage } from "./logbook/pages/ProfilePage";
import { ListPagination, ListSearch, SortableColumnHeader, useSortableList } from "./logbook/SortableList";
import { OnboardingChecklist } from "./onboarding/OnboardingChecklist";
import { useOnboardingProfile } from "./onboarding/useOnboardingProfile";
import type { OnboardingTaskId } from "../lib/onboarding/tasks";
import type { ProfilePreferences } from "./onboarding/useOnboardingProfile";
import { DateTimeFormatProvider } from "../lib/DateTimeFormatProvider";
import { formatStoredDateTime } from "../lib/date-time-format";

type AdminUser = { id: string; name: string; email: string; groups: string[] };
const adminUserColumns = [
  { key: "name", value: (user: AdminUser) => user.name },
  { key: "email", value: (user: AdminUser) => user.email },
  { key: "groups", value: (user: AdminUser) => user.groups },
];
type SocialUser = { id: string; username: string; avatar?: string; sailMiles: number; motorMiles: number; logbookSheets: number; boats: number };
type PrintTarget = { mode: "filled"; sheetId: string; showCourseColumns: boolean } | { mode: "empty"; showCourseColumns: boolean } | null;
type DemoRestrictedFeature = "sharing" | "scanner" | "images";
type ConcurrentEntity = Boat | PersistedLogbook["crewMembers"][number] | LogSheet | LogLine;

function concurrencyMetadata(entity?: ConcurrentEntity) {
  return entity?.revision && entity.createdAt && entity.updatedAt
    ? { revision: entity.revision, createdAt: entity.createdAt, updatedAt: entity.updatedAt }
    : undefined;
}

function withCurrentConcurrency<Entity extends ConcurrentEntity>(entity: Entity, current?: ConcurrentEntity): Entity {
  return { ...entity, ...concurrencyMetadata(current) };
}

type SheetInlineField =
  | "title"
  | "boatId"
  | "departed"
  | "from"
  | "arrived"
  | "to"
  | "remarks";

type SheetFormPreferences = Pick<ProfilePreferences, "defaultBoatId">;
type LineFormPreferences = Pick<
  ProfilePreferences,
  "windUnit" | "waterHeightUnit" | "temperatureUnit"
>;

const fallbackLinePreferences: LineFormPreferences = {
  windUnit: "bft",
  waterHeightUnit: "m",
  temperatureUnit: "°C",
};

function resolvePreferredBoatId(
  logbook: PersistedLogbook,
  preferences: SheetFormPreferences,
) {
  const availableBoats = activeBoats(logbook.boats);
  return availableBoats.some((boat) => boat.id === preferences.defaultBoatId)
    ? preferences.defaultBoatId
    : (availableBoats[0]?.id ?? "");
}

function createDefaultSheetForm(
  logbook: PersistedLogbook,
  preferences: SheetFormPreferences,
) {
  return defaultSheetForm(resolvePreferredBoatId(logbook, preferences));
}

function createDefaultLineForm(preferences: LineFormPreferences): LineForm {
  return {
    ...defaultLineForm,
    windUnit: preferences.windUnit,
    seaUnit: preferences.waterHeightUnit,
    tideUnit: preferences.waterHeightUnit,
    temperatureUnit: preferences.temperatureUnit,
  };
}

function monthLabelForSheet(sheet: LogSheet) {
  const source = sheet.route.departed || sheet.route.arrived;
  const isoMatch = source.match(/(\d{4})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}`;
  const parsed = Date.parse(source.replace(",", ""));
  if (Number.isFinite(parsed)) {
    const date = new Date(parsed);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  return "";
}

function withCalculatedSheetMetrics(sheet: LogSheet, motionStationaryThresholdNm: number): LogSheet {
  return { ...sheet, metrics: calculateLogSheetMetrics(sheet.lines, sheet.route, { stationaryDistanceThresholdNm: motionStationaryThresholdNm }) };
}

function calculateSheetSummary(sheet: LogSheet, motionStationaryThresholdNm: number) {
  const metrics = calculateLogSheetMetrics(sheet.lines, sheet.route, { stationaryDistanceThresholdNm: motionStationaryThresholdNm });
  return {
    motorMiles: metrics.motorMiles,
    sailMiles: metrics.sailMiles,
    totalMiles: metrics.totalMiles,
    durationMinutes: metrics.overallDurationMinutes ?? metrics.durationMinutes,
    motionDurationMinutes: metrics.motionDurationMinutes,
    duration: formatLogSheetDuration(metrics.overallDurationMinutes ?? metrics.durationMinutes),
    motionDuration: formatLogSheetDuration(metrics.motionDurationMinutes),
    motorHours: metrics.motorHours,
    engineHours: metrics.engineHours ?? {},
    motorHoursDuration: formatEngineHours(metrics.motorHours),
    propulsionDuration: formatLogSheetDuration(metrics.propulsionDurationMinutes ?? 0),
  };
}


export function LogbookApp({
  userId,
  userEmail,
  userName,
  userGroups = [],
}: {
  userId?: string;
  userEmail?: string;
  userName?: string;
  userGroups?: string[];
}) {
  const { t, locale, setLocale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const [logbook, setLogbook] = useState<PersistedLogbook>(defaultLogbook);
  const [turnFilterId, setTurnFilterId] = useState("");
  const [turnClock, setTurnClock] = useState(0);
  const [activeSheetId, setActiveSheetId] = useState("");
  const [sheetOverviewState, setSheetOverviewState] = useState<SheetOverviewState | undefined>();
  const [sheetNavigationIds, setSheetNavigationIds] = useState<string[] | null>(null);
  const [isBackendReady, setIsBackendReady] = useState(false);
  const [routePath, setRoutePath] = useState(pathname);
  const [editorRoutePath, setEditorRoutePath] = useState<string | null>(null);
  const [activeModule, setActiveModule] = useState<ActiveView>("dashboard");
  const [showCourseColumnsOverride, setShowCourseColumnsOverride] = useState<{
    sheetId: string;
    isVisible: boolean;
  } | null>(null);
  const [showNewSheet, setShowNewSheet] = useState(false);
  const [printTarget, setPrintTarget] = useState<PrintTarget>(null);
  const [demoRestrictedFeature, setDemoRestrictedFeature] = useState<DemoRestrictedFeature | null>(null);
  const [showBoatManager, setShowBoatManager] = useState(false);
  const [sheetForm, setSheetForm] = useState<SheetForm>(
    defaultSheetForm(""),
  );
  const [boatForm, setBoatForm] = useState<BoatForm>(defaultBoatForm);
  const [technicalDrafts, setTechnicalDrafts] = useState<Record<string, TechnicalLogDraft>>({});
  const [lineForms, setLineForms] = useState<Record<string, { sheetId: string; form: LineForm; isNew: boolean }>>({});
  const [crewForm, setCrewForm] = useState<CrewForm>(defaultCrewForm);
  const [editingBoatId, setEditingBoatId] = useState<string | null>(null);
  const [editingSheetId, setEditingSheetId] = useState<string | null>(null);
  const [editingSheetField, setEditingSheetField] =
    useState<SheetInlineField | null>(null);
  const [sheetInlineDraft, setSheetInlineDraft] = useState("");
  const [sheetInlineTimezoneDraft, setSheetInlineTimezoneDraft] = useState(timezoneOffsetFromStamp(""));
  const [selectedBoatId, setSelectedBoatId] = useState(
    defaultLogbook.boats[0]?.id ?? "",
  );
  const [scannerBoatId, setScannerBoatId] = useState(defaultLogbook.boats[0]?.id ?? "");
  const [logsheetBoatFilterId, setLogsheetBoatFilterId] = useState("");
  const [selectedScannerFiles, setSelectedScannerFiles] = useState<File[]>([]);
  const [isScannerPrivacyConfirmed, setIsScannerPrivacyConfirmed] =
    useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [selectedCrewIndex, setSelectedCrewIndex] = useState(-2);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const saves = usePendingSaves();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [smartLineStatus, setSmartLineStatus] = useState<"idle" | "loading" | "error">("idle");
  const [smartLineProgress, setSmartLineProgress] = useState<{ draftId: string; location: boolean; weather: boolean } | null>(null);
  const [smartMotionStatus, setSmartMotionStatus] = useState<"idle" | "tracking">("idle");
  const [nameForm, setNameForm] = useState({
    name: userName ?? "",
    currentPassword: "",
  });
  const [emailForm, setEmailForm] = useState({
    email: userEmail ?? "",
    currentPassword: "",
  });
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [deleteForm, setDeleteForm] = useState({
    currentPassword: "",
    confirmation: "",
  });
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);
  const [directoryUsers, setDirectoryUsers] = useState<SocialUser[]>([]);
  const [knownGroups, setKnownGroups] = useState<string[]>(userGroups);
  const [adminMessage, setAdminMessage] = useState<string | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [groupDrafts, setGroupDrafts] = useState<Record<string, string>>({});
  const logbookRef = useRef(logbook);
  const pendingMutationsRef = useRef(new Map<string, number>());
  const failedMutationsRef = useRef(new Map<string, number>());
  const mutationQueuesRef = useRef(new Map<string, Promise<void>>());
  const lineMutationQueueRef = useRef(new LineMutationQueue());
  const mutationSequenceRef = useRef(0);
  const editorSessionRef = useRef(0);
  const initializedRouteRef = useRef<string | null>(null);

  function isCurrentEditor(session: number, path: string) {
    return editorSessionRef.current === session && window.location.pathname === path;
  }

  function pushAppPath(path: string) {
    if (path === routePath) return;
    editorSessionRef.current += 1;
    window.history.pushState(null, "", path);
    setRoutePath(path);
  }

  function navigate(module: ActiveView, itemId?: string | number) {
    if (module === "admin" && !userGroups.includes("admin")) return;
    setActiveModule(module);
    pushAppPath(modulePath(module, itemId));
  }

  useEffect(() => {
    logbookRef.current = logbook;
  }, [logbook]);

  const {
    accountEmail,
    accountName,
    isNavSlim,
    isAccountEmailVerified,
    isOnboardingComplete,
    isSavingOnboarding,
    onboardingCompletedTasks,
    onboardingCompletion,
    preferences,
    profileAvatar,
    hasUploadedAvatar,
    setAccountEmail,
    setIsAccountEmailVerified,
    setAccountName,
    setProfileAvatar,
    setHasUploadedAvatar,
    theme,
    updateOnboardingCompletedTasks,
    updatePreferences,
  } = useOnboardingProfile({
    activeModule,
    initialEmail: userEmail,
    initialName: userName,
    logbook,
    onProfileError: setProfileError,
    onProfileMessage: setProfileMessage,
    onLocaleChange: setLocale,
    t,
  });
  const adminList = useSortableList(adminUsers, adminUserColumns, preferences.defaultPageSize);

  async function logout() {
    setSaveError(null);
    setIsLoggingOut(true);
    await signOut({ redirect: false });
    window.location.assign("/login");
  }

  const preferredBoatId = resolvePreferredBoatId(logbook, preferences);
  const preferredCrewMemberIds = preferences.defaultCrewMemberIds.filter((crewId) =>
    logbook.crewMembers.some((crew) => crew.id === crewId),
  );
  const sheetDefaults = useMemo(
    () => createDefaultSheetForm(logbook, preferences),
    [logbook, preferences],
  );
  const lineDefaults = useMemo(
    () => createDefaultLineForm(preferences),
    [preferences],
  );

  const updateShowCourseColumnsDisplay = useCallback(
    (isVisible: boolean) => {
      setShowCourseColumnsOverride({ sheetId: activeSheetId, isVisible });
    },
    [activeSheetId],
  );

  type FocusedMutation =
    | { kind: "boat"; entity: Boat; isNew?: boolean }
    | { kind: "crew"; entity: PersistedLogbook["crewMembers"][number]; isNew?: boolean }
    | { kind: "sheet"; entity: LogSheet; isNew?: boolean }
    | { kind: "sheet"; id: string }
    | { kind: "line"; sheetId: string; entity: LogLine; isNew: boolean; previousLineIds: string[]; lineIds: string[] }
    | { kind: "line-deletion"; sheetId: string; id: string; revision: number }
    | { kind: "deletion"; entityKind: "boat" | "crew" | "sheet"; id: string; revision: number; password?: string };

  async function saveLogbookNow(nextLogbook: PersistedLogbook, mutation: FocusedMutation) {
    if (mutation.kind === "line" || mutation.kind === "line-deletion") {
      const before = logbookRef.current.sheets.find(sheet => sheet.id === mutation.sheetId);
      nextLogbook = { ...nextLogbook, sheets: nextLogbook.sheets.map(sheet => sheet.id === before?.id && before.scannerWarnings
        ? { ...sheet, scannerWarnings: updateScannerWarnings(before.scannerWarnings, before.lines, sheet.lines) }
        : sheet) };
    }
    logbookRef.current = nextLogbook;
    setLogbook(nextLogbook);
    setSaveError(null);
    const id = mutation.kind === "line-deletion" || mutation.kind === "deletion" || "id" in mutation ? mutation.id : mutation.entity.id;
    const key = mutation.kind === "line" || mutation.kind === "line-deletion"
      ? `line:${mutation.sheetId}:${id}`
      : `${mutation.kind === "deletion" ? mutation.entityKind : mutation.kind}:${id}`;
    const sequence = ++mutationSequenceRef.current;
    pendingMutationsRef.current.set(key, sequence);
    failedMutationsRef.current.delete(key);
    if (!isBackendReady) return true;
    // Sheet saves replace their child collections, so requests for the same entity
    // must not overlap. The queue also preserves the order of rapid optimistic edits.
    if (mutation.kind === "line") {
      const submitted = mutation.entity;
      const succeeded = await lineMutationQueueRef.current.enqueue(
        {
          sheetId: mutation.sheetId,
          lineId: submitted.id,
          isNew: mutation.isNew,
          previousLineIds: mutation.previousLineIds,
          lineIds: mutation.lineIds,
        },
        async () => {
          const current = logbookRef.current;
          const entity = withCurrentConcurrency(submitted, current.sheets.find(sheet => sheet.id === mutation.sheetId)?.lines.find(line => line.id === submitted.id));
          const response = await persistLogLine(mutation.sheetId, entity, mutation.isNew && !entity.revision).catch(() => undefined);
          if (!response?.ok) return false;
          const persisted = await response.clone().json().catch(() => undefined) as LogLine | undefined;
          if (persisted) mergePersistedMutation("line", submitted.id, entity, persisted, mutation.sheetId);
          return true;
        },
        async ({ lineIds }) => (await reorderLogLines(mutation.sheetId, lineIds).catch(() => undefined))?.ok ?? false,
      );
      if (!succeeded) {
        failedMutationsRef.current.set(key, sequence);
        setSaveError(t("logbook.saveError"));
      }
      if (pendingMutationsRef.current.get(key) !== sequence) return succeeded;
      pendingMutationsRef.current.delete(key);
      if (succeeded) {
        failedMutationsRef.current.delete(key);
        if (failedMutationsRef.current.size === 0) setSaveError(null);
        await refreshScannerWarnings(mutation.sheetId);
      }
      return succeeded;
    }
    const previousRequest = mutationQueuesRef.current.get(key) ?? Promise.resolve();
    let response: Response | undefined;
    let requestError: unknown;
    let persistedEntity: Boat | CrewMember | LogSheet | LogLine | undefined;
    const request = previousRequest.catch(() => undefined).then(async () => {
      const current = logbookRef.current;
      const entity = "entity" in mutation
        ? withCurrentConcurrency(mutation.entity, mutation.kind === "boat"
          ? current.boats.find(item => item.id === mutation.entity.id)
          : mutation.kind === "crew"
            ? current.crewMembers.find(item => item.id === mutation.entity.id)
            : current.sheets.find(item => item.id === mutation.entity.id))
        : mutation.kind === "sheet"
          ? current.sheets.find(sheet => sheet.id === mutation.id)
          : undefined;
      response = await (mutation.kind === "boat" ? persistBoat(entity as Boat, mutation.isNew)
        : mutation.kind === "crew" ? persistCrewMember(entity as CrewMember, mutation.isNew)
        : mutation.kind === "line-deletion" ? persistDeleteLogLine(mutation.sheetId, mutation.id, mutation.revision)
        : mutation.kind === "sheet" ? persistSheet(entity as LogSheet ?? current.sheets.find((sheet) => "id" in mutation && sheet.id === mutation.id)!, "isNew" in mutation && mutation.isNew)
        : deleteLogbookEntity(mutation.entityKind, mutation.id, mutation.revision, undefined, mutation.password)).catch((error) => {
          requestError = error;
          return undefined;
        });
      if (response?.ok && entity && (mutation.kind === "boat" || mutation.kind === "crew" || mutation.kind === "sheet")) {
        persistedEntity = await response.clone().json().catch(() => undefined) as typeof persistedEntity;
        if (persistedEntity) mergePersistedMutation(mutation.kind, id, entity as typeof persistedEntity, persistedEntity);
      }
    });
    mutationQueuesRef.current.set(key, request);
    await request;
    if (mutationQueuesRef.current.get(key) === request) mutationQueuesRef.current.delete(key);
    if (!response?.ok) {
      failedMutationsRef.current.set(key, sequence);
      setSaveError(`${t("logbook.saveError")} ${await mutationErrorDetail(response, requestError)}`);
    }
    // An older response must never clear or mark a later edit of the same entity.
    if (pendingMutationsRef.current.get(key) !== sequence) return response?.ok ?? false;
    pendingMutationsRef.current.delete(key);
    if (response?.ok) {
      failedMutationsRef.current.delete(key);
      if (failedMutationsRef.current.size === 0) setSaveError(null);
      if (mutation.kind === "line-deletion") await refreshScannerWarnings(mutation.sheetId);
      return true;
    }
    return false;
  }

  async function refreshScannerWarnings(sheetId: string) {
    const submitted = logbookRef.current.sheets.find(sheet => sheet.id === sheetId);
    if (!submitted || (submitted.source !== "scanner" && !submitted.scannerWarnings)) return;
    try {
      const response = await fetch("/api/logbook");
      if (!response.ok) throw new Error("Unable to refresh scanner warnings");
      const stored = (await response.json()) as PersistedLogbook;
      const persisted = stored.sheets.find(sheet => sheet.id === sheetId);
      if (!persisted) return;
      const current = logbookRef.current;
      const updated = { ...current, sheets: current.sheets.map(sheet => {
        return sheet.id === sheetId ? mergeScannerWarningState(sheet, submitted, persisted) : sheet;
      }) };
      logbookRef.current = updated;
      setLogbook(updated);
    } catch { setSaveError(t("logbook.saveError")); }
  }

  function mergePersistedMutation(kind: "boat" | "crew" | "sheet" | "line", entityId: string, submitted: Boat | CrewMember | LogSheet | LogLine, persisted: Boat | CrewMember | LogSheet | LogLine, sheetId?: string) {
    const current = logbookRef.current;
    const updated: PersistedLogbook = kind === "boat"
      ? { ...current, boats: current.boats.map(entity => entity.id === entityId ? mergeMutationResult(entity, submitted as Boat, persisted as Boat) : entity) }
      : kind === "crew"
        ? { ...current, crewMembers: current.crewMembers.map(entity => entity.id === entityId ? mergeMutationResult(entity, submitted as CrewMember, persisted as CrewMember) : entity) }
        : { ...current, sheets: current.sheets.map(sheet => kind === "sheet" && sheet.id === entityId
          ? mergeMutationResult(sheet, submitted as LogSheet, { ...(persisted as LogSheet), lines: sheet.lines })
          : kind === "line" && sheet.id === sheetId
            ? { ...sheet, lines: sheet.lines.map(entity => entity.id === entityId ? mergeMutationResult(entity, submitted as LogLine, persisted as LogLine) : entity) }
            : sheet) };
    logbookRef.current = updated;
    setLogbook(updated);
  }

  useEffect(() => {
    let isMounted = true;
    async function loadLogbook() {
      const response = await fetch("/api/logbook");
      if (response.status === 401) {
        await signOut({ redirect: false });
        window.location.assign("/login");
        return;
      }
      if (!response.ok) throw new Error("Unable to load logbook");
      const storedLogbook = (await response.json()) as PersistedLogbook;
      if (!isMounted) return;
      const route = routeFromPathname(window.location.pathname);
      const routedBoat = route.view === "boats"
        ? storedLogbook.boats.find(boat => boat.id === route.itemId) : undefined;
      const availableStoredBoats = activeBoats(storedLogbook.boats);
      const fallbackBoat = availableStoredBoats[0] ?? storedLogbook.boats[0] ?? emptyBoat;
      const nextBoat = routedBoat ?? fallbackBoat;

      logbookRef.current = storedLogbook;
      pendingMutationsRef.current.clear();
      failedMutationsRef.current.clear();
      mutationQueuesRef.current.clear();
      lineMutationQueueRef.current.clear();
      setLogbook(storedLogbook);
      setScannerBoatId(
        availableStoredBoats.length === 1
          ? availableStoredBoats[0].id
          : (availableStoredBoats.some((boat) => boat.id === nextBoat.id) ? nextBoat.id : availableStoredBoats[0]?.id ?? ""),
      );
      setIsBackendReady(true);
    }
    loadLogbook().catch(() => setIsBackendReady(true));
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    // Keep direct Next.js navigations and browser history changes in sync without
    // using router.push for in-app module changes, which would remount/refetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRoutePath(pathname);
  }, [pathname]);

  useEffect(() => {
    const syncFromHistory = () => {
      editorSessionRef.current += 1;
      setRoutePath(window.location.pathname);
    };
    window.addEventListener("popstate", syncFromHistory);
    return () => window.removeEventListener("popstate", syncFromHistory);
  }, []);

  useEffect(() => {
    if (!isBackendReady || routePath !== window.location.pathname) return;
    // Initialize only when entering a route. Background saves must not overwrite
    // an editor the user is still typing in.
    const { view, itemId } = routeFromPathname(routePath);
    const current = logbookRef.current;
    const sheet = (view === "details" || view === "logbooks") && itemId !== "new"
      ? current.sheets.find(candidate => candidate.id === itemId) : undefined;
    const boat = view === "boats" && itemId !== "new"
      ? current.boats.find(candidate => candidate.id === itemId) : undefined;
    const crewIndex = view === "crew" && itemId && itemId !== "new"
      ? (/^\d+$/.test(itemId) ? Number(itemId) : current.crewMembers.findIndex(member => member.id === itemId)) : -2;
    const crew = current.crewMembers[crewIndex];
    const identity = `${routePath}:${sheet?.id ?? boat?.id ?? crew?.id ?? ""}`;
    if (initializedRouteRef.current === identity) return;
    initializedRouteRef.current = identity;
    setEditorRoutePath(routePath);
    setActiveModule(view);
    setShowNewSheet(view === "details" && itemId === "new");
    setShowBoatManager(view === "boats" && itemId === "new");
    setEditingSheetId(null);
    setActiveSheetId(sheet?.id ?? "");
    setSheetForm(sheet ? sheetToForm(sheet) : sheetDefaults);
    setEditingBoatId(boat?.id ?? null);
    setSelectedBoatId(boat?.id ?? "");
    setBoatForm(boat ? boatToForm(boat) : defaultBoatForm);
    setSelectedCrewIndex(view === "crew" && itemId === "new" ? -1 : crew ? crewIndex : -2);
    setCrewForm(crew ? crewToForm(crew) : defaultCrewForm);
    setEditingSheetField(null);
    setSheetInlineDraft("");
    setSheetInlineTimezoneDraft(timezoneOffsetFromStamp(""));
    setSaveError(null);
  }, [routePath, isBackendReady, sheetDefaults]);

  useEffect(() => {
    const tick = () => setTurnClock(Date.now()); tick();
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isBackendReady) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch("/api/logbook/turns", { signal: controller.signal }).then(async response => {
        if (!response.ok) return;
        const state = await response.json() as TurnState;
        if (!controller.signal.aborted) setLogbook(current => (current.turnState?.revision ?? 0) > state.revision ? current : ({ ...current, turnState: state }));
      }).catch(() => undefined);
    }, 500);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [isBackendReady, logbook.sheets]);

  async function mutateTurn(operation: TurnAction) {
    const response = await fetch("/api/logbook/turns", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision: logbookRef.current.turnState?.revision, operation }) });
    if (!response.ok) {
      const fresh = await fetch("/api/logbook/turns");
      if (fresh.ok) { const state = await fresh.json() as TurnState; setLogbook(current => ({...current,turnState:state})); }
      throw new Error(t("turns.error"));
    }
    const state = await response.json() as TurnState;
    setLogbook(current => ({...current,turnState:state}));
    if (operation.action === "merge") setTurnFilterId(current => current === operation.nextId ? operation.turnId : current);
  }

  function openTurnSheets(id: string) {
    setTurnFilterId(id); setLogsheetBoatFilterId(""); setSheetOverviewState(undefined); navigate("logbooks");
  }

  const loadAdminUsers = useCallback(async () => {
    await Promise.resolve();
    setAdminError(null);
    const response = await fetch("/api/admin/users");
    const payload = (await response.json().catch(() => ({}))) as {
      users?: AdminUser[];
      groups?: string[];
      error?: string;
    };
    if (!response.ok) {
      setAdminError(payload.error ?? t("admin.unableLoadUsers"));
      return;
    }
    setAdminUsers(payload.users ?? []);
    setKnownGroups(payload.groups ?? []);
  }, [t]);

  const loadDirectoryUsers = useCallback(async () => {
    const response = await fetch("/api/users");
    const payload = (await response.json().catch(() => ({}))) as { users?: SocialUser[] };
    if (!response.ok) return;
    setDirectoryUsers(payload.users ?? []);
  }, []);

  useEffect(() => {
    if (activeModule !== "users" || directoryUsers.length > 0) return;
    const timeout = window.setTimeout(() => {
      loadDirectoryUsers().catch(() => undefined);
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [activeModule, directoryUsers.length, loadDirectoryUsers]);

  useEffect(() => {
    if (
      activeModule !== "admin" ||
      !userGroups.includes("admin") ||
      adminUsers.length > 0
    ) return;
    const timeout = window.setTimeout(() => {
      loadAdminUsers().catch(() => undefined);
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [activeModule, adminUsers.length, loadAdminUsers, userGroups]);

  async function refreshLogbookAfterScan(sheetId: string) {
    const response = await fetch("/api/logbook");
    if (!response.ok) throw new Error("Unable to refresh scanned logbook");
    const storedLogbook = (await response.json()) as PersistedLogbook;
    const scannedSheet = storedLogbook.sheets.find(
      (sheet) => sheet.id === sheetId,
    );
    if (!scannedSheet) throw new Error("The scanned log sheet was saved but could not be loaded.");
    logbookRef.current = storedLogbook;
    setLogbook(storedLogbook);
    setShowNewSheet(false);
    setEditingSheetId(null);
    setActiveSheetId(scannedSheet.id);
    setSheetForm(sheetToForm(scannedSheet));
    navigate("details", scannedSheet.id);
  }

  function selectScannerFiles(files: FileList | File[] | null, boatId: string) {
    if (userGroups.includes("demo")) {
      setDemoRestrictedFeature("scanner");
      return;
    }
    if (!files?.length) return;
    if (!boatId) {
      const message = t("logbooks.createBoatBeforeScan");
      setScannerError(message);
      setSaveError(message);
      return;
    }
    setScannerBoatId(boatId);
    setSelectedScannerFiles(Array.from(files));
    setIsScannerPrivacyConfirmed(false);
    setScannerError(null);
  }

  function cancelScannerUpload() {
    setSelectedScannerFiles([]);
    setIsScannerPrivacyConfirmed(false);
  }

  async function createSheetFromScan(files: File[], boatId: string) {
    if (!boatId) {
      const message = t("logbooks.createBoatBeforeScan");
      setScannerError(message);
      setSaveError(message);
      return;
    }
    if (files.length === 0) return;

    const upload = new FormData();
    upload.append("boatId", boatId);
    files.forEach((file) => upload.append("files", file));

    setIsScannerPrivacyConfirmed(true);
    setIsScanning(true);
    setScannerError(null);
    setSaveError(null);
    try {
      const response = await fetch("/api/logbook/scanner", {
        method: "POST",
        body: upload,
      });
      const payload = await readScannerUploadResponse(response, t("logbooks.scanUploadError"));
      await refreshLogbookAfterScan(payload.sheetId);
      setSelectedScannerFiles([]);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : t("logbooks.scanUploadError");
      setScannerError(message);
      setSaveError(message);
      setIsScannerPrivacyConfirmed(false);
    } finally {
      setIsScanning(false);
    }
  }

  const activeSheet =
    logbook.sheets.find((sheet) => sheet.id === activeSheetId) ??
    emptySheet;
  const activeBoat =
    logbook.boats.find((boat) => boat.id === activeSheet.boatId) ??
    logbook.boats[0] ??
    emptyBoat;
  const showCourseColumns =
    showCourseColumnsOverride?.sheetId === activeSheet.id
      ? showCourseColumnsOverride.isVisible
      : preferences.showCourseConversionTable;
  const selectedBoat = logbook.boats.find(boat => boat.id === editingBoatId && boat.id === selectedBoatId);
  const selectedCrew =
    selectedCrewIndex >= 0 ? logbook.crewMembers.find(member => member.id === crewForm.id) : undefined;
  const availableBoats = activeBoats(logbook.boats);
  const effectiveScannerBoatId =
    availableBoats.length === 1
      ? availableBoats[0].id
      : availableBoats.some((boat) => boat.id === scannerBoatId)
        ? scannerBoatId
        : preferredBoatId;
  const isAdmin = userGroups.includes("admin");
  const isActiveSheetLocked = activeSheet.status === "Locked";
  const activeSheetSummary = useMemo(
    () => calculateSheetSummary(activeSheet, preferences.motionStationaryThresholdNm),
    [activeSheet, preferences.motionStationaryThresholdNm],
  );
  const printSheet = printTarget?.mode === "filled"
    ? logbook.sheets.find((sheet) => sheet.id === printTarget.sheetId)
    : undefined;
  const printBoat = printSheet
    ? logbook.boats.find((boat) => boat.id === printSheet.boatId)
    : activeBoat;
  const printSummary = printSheet ? calculateSheetSummary(printSheet, preferences.motionStationaryThresholdNm) : undefined;

  useEffect(() => {
    if (!printTarget) return;

    const clearPrintTarget = () => setPrintTarget(null);
    const printTimer = window.setTimeout(() => {
      window.print();
    }, 0);
    const fallbackTimer = window.setTimeout(clearPrintTarget, 60_000);

    window.addEventListener("afterprint", clearPrintTarget);

    return () => {
      window.clearTimeout(printTimer);
      window.clearTimeout(fallbackTimer);
      window.removeEventListener("afterprint", clearPrintTarget);
    };
  }, [printTarget]);
  const canEditActiveSheetMasterData = activeSheet.status === "Draft";
  const sheetInlineActions = editingSheetField ? (
    <span className="inline-value-actions">
      <SaveButton saveKey="sheet-inline"
        type="button"
        aria-label={t("details.approveChange")}
        onClick={(event) => {
          const invalid = event.currentTarget.closest(".inline-value-editor")?.querySelector<HTMLInputElement>("input:invalid");
          if (invalid) { invalid.reportValidity(); return; }
          void saveSheetInlineField();
        }}
      >
        ✅
      </SaveButton>
      <button
        type="button"
        aria-label={t("details.cancelChange")}
        onClick={cancelSheetInlineEdit}
      >
        ❎
      </button>
    </span>
  ) : null;
  const renderInlineTextField = (
    field: SheetInlineField,
    value: string,
    fallback = "—",
    inputType = "text",
  ) =>
    editingSheetField === field ? (
      <span className={`inline-value-editor inline-value-editor-${field}`}>
        {inputType === "textarea" ? (
          <textarea
            aria-label={`${t("details.edit")} ${field}`}
            value={sheetInlineDraft}
            onChange={(event) => setSheetInlineDraft(event.target.value)}
            rows={5}
            autoFocus
          />
        ) : (
          <input
            type={inputType}
            aria-label={`${t("details.edit")} ${field}`}
            value={sheetInlineDraft}
            onChange={(event) => setSheetInlineDraft(event.target.value)}
            autoFocus
          />
        )}
        {sheetInlineActions}
      </span>
    ) : (
      <button
        type="button"
        className="inline-value-button"
        disabled={!canEditActiveSheetMasterData}
        onClick={() => startEditingSheetField(field, value)}
      >
        {value || fallback}
      </button>
    );
  const renderInlineBoatField = () =>
    editingSheetField === "boatId" ? (
      <span className="inline-value-editor inline-value-editor-boatId">
        <select
          aria-label={t("details.editBoat")}
          value={sheetInlineDraft}
          onChange={(event) => setSheetInlineDraft(event.target.value)}
          autoFocus
        >
          {availableBoats.map((boat) => (
            <option key={boat.id} value={boat.id}>
              {boat.name}
            </option>
          ))}
        </select>
        {sheetInlineActions}
      </span>
    ) : (
      <button
        type="button"
        className="inline-value-button"
        disabled={!canEditActiveSheetMasterData}
        onClick={() => startEditingSheetField("boatId", activeSheet.boatId)}
      >
        {activeBoat.name}
      </button>
    );
  const renderInlineDateField = (field: SheetInlineField, stamp: string) =>
    editingSheetField === field ? (
      <span className={`inline-value-editor inline-value-editor-${field}`}>
        <PreferenceDateTimeInput

          aria-label={`${t("details.edit")} ${field}`}
          value={sheetInlineDraft}
          onChange={(event) => setSheetInlineDraft(event.target.value)}
          autoFocus
        />
        <select
          aria-label={`${t("details.edit")} ${field} time zone`}
          value={sheetInlineTimezoneDraft}
          onChange={(event) => setSheetInlineTimezoneDraft(event.target.value)}
        >
          {timeZoneOffsetOptions.map((offset) => (
            <option key={offset} value={offset}>
              UTC{offset}
            </option>
          ))}
        </select>
        {sheetInlineActions}
      </span>
    ) : (
      <button
        type="button"
        className="inline-value-button"
        disabled={!canEditActiveSheetMasterData}
        onClick={() =>
          startEditingSheetField(
            field,
            dateTimeLocalFromStamp(stamp),
            timezoneOffsetFromStamp(stamp),
          )
        }
      >
        {stamp ? formatStoredDateTime(stamp, preferences.dateFormat, preferences.timeFormat, locale) : "—"}
      </button>
    );
  const navigationIds = (sheetNavigationIds ?? logbook.sheets.map(sheet => sheet.id)).filter(id => logbook.sheets.some(sheet => sheet.id === id));
  const sheetNavigationIndex = navigationIds.indexOf(activeSheet.id);
  async function navigateAdjacentSheet(id?: string) {
    if (!id) return;
    const session = editorSessionRef.current;
    const path = routePath;
    await Promise.all([...mutationQueuesRef.current.values(), lineMutationQueueRef.current.drain()]);
    if (!isCurrentEditor(session, path) || failedMutationsRef.current.size || pendingMutationsRef.current.size) return;
    setActiveSheetId(id);
    navigate("details", id);
  }

  const technicalCheckSuggestions = useMemo(() => {
    const seen = new Set<string>();
    const suggestions: string[] = [];
    for (const sheet of logbook.sheets) {
      for (const item of sheet.technicalChecks) {
        const suggestion = item.text.trim();
        const key = suggestion.toLocaleLowerCase();
        if (!suggestion || seen.has(key)) continue;
        seen.add(key);
        suggestions.push(suggestion);
      }
    }
    return suggestions;
  }, [logbook.sheets]);

  const crewAssignments = useMemo(
    () =>
      logbook.crewMembers.map((member) => ({
        member,
        sheets: logbook.sheets.flatMap((sheet) =>
          sheet.crew.findIndex((crew) => crew.id === member.id) >= 0
            ? [
                {
                  sheet,
                  isSkipper:
                    sheet.crew.findIndex((crew) => crew.id === member.id) === 0,
                },
              ]
            : [],
        ),
      })),
    [logbook],
  );

  const stats = useMemo(() => {
    const sheetsWithMetrics = logbook.sheets.map((sheet) => ({
      sheet,
      metrics: calculateLogSheetMetrics(sheet.lines, sheet.route, { stationaryDistanceThresholdNm: preferences.motionStationaryThresholdNm }),
    }));
    const aggregateStatistics = calculateLogbookStatistics(logbook.sheets, preferences.motionStationaryThresholdNm);
    const totalNm = aggregateStatistics.totalMiles;
    const sailNm = aggregateStatistics.sailMiles;
    const motorNm = aggregateStatistics.motorMiles;
    const durationMinutes = sheetsWithMetrics.reduce((sum, item) => sum + (item.metrics.overallDurationMinutes ?? item.metrics.durationMinutes ?? 0), 0);
    const motionDurationMinutes = sheetsWithMetrics.reduce((sum, item) => sum + item.metrics.motionDurationMinutes, 0);
    const motorHours = sheetsWithMetrics.reduce((sum, item) => sum + item.metrics.motorHours, 0);
    const timeline = sheetsWithMetrics
      .slice().sort((a, b) => a.sheet.route.departed.localeCompare(b.sheet.route.departed))
      .map((item) => ({ label: monthLabelForSheet(item.sheet), totalNm: item.metrics.totalMiles, sailNm: item.metrics.sailMiles, motorNm: item.metrics.motorMiles, overallMinutes: item.metrics.overallDurationMinutes ?? item.metrics.durationMinutes ?? 0, motionMinutes: item.metrics.motionDurationMinutes, motorMinutes: item.metrics.motorHours * 60 }));
    const boatDistribution = logbook.boats.map((boat) => ({
      boatName: boat.name,
      totalNm: sheetsWithMetrics
        .filter((item) => item.sheet.boatId === boat.id)
        .reduce((sum, item) => sum + item.metrics.totalMiles, 0),
    })).filter((item) => item.totalNm > 0);
    return {
      totalNm,
      sailNm,
      motorNm,
      durationMinutes,
      motionDurationMinutes,
      motorHours,
      sailingDays: aggregateStatistics.sailingDays,
      daysAtSea: aggregateStatistics.daysAtSea,
      timeline,
      boatDistribution,
      sheets: logbook.sheets.length,
      boats: logbook.boats.length,
    };
  }, [logbook, preferences.motionStationaryThresholdNm]);

  function saveBoat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return saves.run("boat", () => performSaveBoat());
  }

  async function performSaveBoat() {
    const session = editorSessionRef.current;
    const savedPath = routePath;
    if (!showBoatManager && !selectedBoat) return;
    const id = editingBoatId ?? createId();
    const currentLogbook = logbookRef.current;
    const previousBoat = currentLogbook.boats.find((boat) => boat.id === id);
    const boat: Boat = {
      id,
      ...concurrencyMetadata(previousBoat),
      archived: previousBoat?.archived ?? false,
      name: boatForm.name,
      type: boatForm.type,
      registration: boatForm.registration,
      flagState: boatForm.flagState,
      homePort: boatForm.homePort,
      owner: boatForm.owner,
      dimensions: boatForm.dimensions,
      manufacturer: boatForm.manufacturer,
      mmsi: boatForm.mmsi,
      logfactor: boatForm.logfactor,
      deviationTable: normalizeDeviationTable(boatForm.deviationTable),
      windDriftTable: normalizeWindDriftTable(boatForm.windDriftTable),
      engines: boatForm.engines,
      image: boatForm.image,
    };
    const nextLogbook = {
      ...currentLogbook,
      boats: editingBoatId
        ? currentLogbook.boats.map((candidate) =>
            candidate.id === editingBoatId ? boat : candidate,
          )
        : [...currentLogbook.boats, boat],
    };
    if (!(await saveLogbookNow(nextLogbook, { kind: "boat", entity: boat, isNew: !editingBoatId }))) return;
    if (!isCurrentEditor(session, savedPath)) return;
    setBoatForm(boatToForm(boat));
    setEditingBoatId(id);
    setShowBoatManager(false);
    pushAppPath(modulePath("boats", id));
    setSelectedBoatId(id);
    setSheetForm((current) => ({ ...current, boatId: id }));
  }

  function saveSheet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return saves.run("sheet", () => performSaveSheet());
  }

  async function performSaveSheet() {
    const session = editorSessionRef.current;
    const savedPath = routePath;
    if (!showNewSheet && !editingSheetId) return;
    const currentLogbook = logbookRef.current;
    const existingSheet = editingSheetId
      ? currentLogbook.sheets.find((sheet) => sheet.id === editingSheetId)
      : undefined;
    const base = existingSheet ?? emptySheet;
    const id = editingSheetId ?? createId();
    const route = {
      from: sheetForm.from,
      to: sheetForm.to,
      departed: routeStamp(sheetForm.fromDate, sheetForm.fromTime, sheetForm.fromTimezone),
      arrived: routeStamp(sheetForm.toDate, sheetForm.toTime, sheetForm.toTimezone),
    };
    const currentUserCrew = currentLogbook.crewMembers.find(
      (crew) => crew.isPrimary,
    ) ??
      currentLogbook.crewMembers.find((crew) => crew.id === "me") ?? {
        id: "me",
        name: accountName || userName || "Current user",
        nationality: "",
        role: "Owner",
        address: "",
        certificate: "",
        isPrimary: true,
      };
    const crewMembers = currentLogbook.crewMembers.some(
      (crew) => crew.id === currentUserCrew.id,
    )
      ? currentLogbook.crewMembers
      : [currentUserCrew, ...currentLogbook.crewMembers];
    const defaultCrewMembers = preferredCrewMemberIds
      .map((crewId) => crewMembers.find((crew) => crew.id === crewId))
      .filter((crew): crew is typeof crewMembers[number] => Boolean(crew));
    const initialCrewSource = defaultCrewMembers.length ? defaultCrewMembers : [currentUserCrew];
    const initialCrew = initialCrewSource.map((crew) => ({
      ...crew,
      embarkationDateTime: dateTimeLocalFromStamp(route.departed),
      embarkationPosition: route.from,
      disembarkationDateTime: dateTimeLocalFromStamp(route.arrived),
      disembarkationPosition: route.to,
    }));
    const sheet: LogSheet = {
      ...base,
      id,
      title: sheetForm.title || "Untitled sheet",
      status: sheetForm.status,
      boatId: sheetForm.boatId,
      route,
      crew: existingSheet?.crew ?? initialCrew,
      remarks: existingSheet?.remarks ?? "",
      technicalChecks: existingSheet?.technicalChecks ?? createTechnicalChecks(preferences.language, preferences.technicalLogTemplate, preferences.enabledStandardTechnicalChecks),
      engineHourCounters: existingSheet?.engineHourCounters ?? (() => {
        const previousSheet = currentLogbook.sheets
          .filter((candidate) => candidate.boatId === sheetForm.boatId && candidate.id !== editingSheetId && candidate.route.departed < route.departed)
          .sort((left, right) => right.route.departed.localeCompare(left.route.departed))[0];
        return Object.fromEntries(Object.entries(previousSheet?.engineHourCounters ?? {}).flatMap(([engineId, reading]) =>
          reading.end === undefined ? [] : [[engineId, { start: reading.end }]],
        ));
      })(),
      lines: existingSheet?.lines ?? [],
      image: sheetForm.image,
    };
    const nextLogbook = {
      ...currentLogbook,
      crewMembers,
      sheets: editingSheetId
        ? currentLogbook.sheets.map((candidate) =>
            candidate.id === editingSheetId ? sheet : candidate,
          )
        : [sheet, ...currentLogbook.sheets],
    };
    if (!(await saveLogbookNow(nextLogbook, { kind: "sheet", entity: sheet, isNew: !editingSheetId }))) return;
    if (!isCurrentEditor(session, savedPath)) return;
    setActiveSheetId(id);
    setEditingSheetId(null);
    setSheetForm(sheetToForm(sheet));
    setShowNewSheet(false);
    pushAppPath(modulePath("details", id));
  }

  async function deleteSelectedBoat() {
    if (
      !selectedBoat ||
      logbookRef.current.sheets.some(
        (sheet) => sheet.boatId === selectedBoat.id,
      )
    )
      return;
    const nextBoats = logbookRef.current.boats.filter(
      (boat) => boat.id !== selectedBoat.id,
    );
    if (!(await saveLogbookNow({ ...logbookRef.current, boats: nextBoats }, { kind: "deletion", entityKind: "boat", id: selectedBoat.id, revision: selectedBoat.revision ?? 0 })))
      return;
    if (window.location.pathname === modulePath("boats", selectedBoat.id)) navigate("boats");
  }

  async function deleteActiveSheet(password: string) {
    const sheet = logbookRef.current.sheets.find(candidate => candidate.id === activeSheet.id);
    if (!sheet) return false;
    const previousLogbook = logbookRef.current;
    const nextLogbook = { ...logbookRef.current, sheets: logbookRef.current.sheets.filter(candidate => candidate.id !== sheet.id) };
    const deleted = await saveLogbookNow(nextLogbook, { kind: "deletion", entityKind: "sheet", id: sheet.id, revision: sheet.revision ?? 0, password });
    if (deleted) navigate("logbooks");
    else {
      logbookRef.current = previousLogbook;
      setLogbook(previousLogbook);
    }
    return deleted;
  }

  async function setSelectedBoatArchived(archived: boolean) {
    if (!selectedBoat?.id) return;
    const nextBoats = logbookRef.current.boats.map((boat) =>
      boat.id === selectedBoat.id ? { ...boat, archived } : boat,
    );
    await saveLogbookNow({ ...logbookRef.current, boats: nextBoats }, { kind: "boat", entity: nextBoats.find((boat) => boat.id === selectedBoat.id)! });
  }

  function showSelectedBoatLogsheets() {
    if (!selectedBoat?.id) return;
    setLogsheetBoatFilterId(selectedBoat.id);
    navigate("logbooks");
  }

  function cancelBoatEdit() {
    navigate("boats");
  }

  async function updateActiveSheetShare(share: LogSheetShareSettings) {
    const nextLogbook = {
      ...logbookRef.current,
      sheets: logbookRef.current.sheets.map((sheet) =>
        sheet.id === activeSheet.id ? { ...sheet, share } : sheet,
      ),
    };
    await saveLogbookNow(nextLogbook, { kind: "sheet", entity: nextLogbook.sheets.find((sheet) => sheet.id === activeSheet.id)! });
  }

  async function updateScannerWarningAcknowledgment(warningId: string, acknowledged: boolean) {
    // Warning review is metadata-only, so it remains available on Locked sheets.
    // Editing the values extracted by the scanner still uses the Draft-only paths.
    const acknowledgedAt = acknowledged ? new Date().toISOString() : undefined;
    const nextLogbook = {
      ...logbookRef.current,
      sheets: logbookRef.current.sheets.map((sheet) => {
        if (sheet.id !== activeSheet.id) return sheet;
        return {
          ...sheet,
          scannerWarningsDismissed: acknowledged ? sheet.scannerWarningsDismissed : false,
          scannerWarnings: (sheet.scannerWarnings ?? []).map((warning) => {
            if (warning.id !== warningId) return warning;
            if (acknowledgedAt) return { ...warning, acknowledgedAt };
            const { acknowledgedAt: _acknowledgedAt, ...restoredWarning } = warning;
            return restoredWarning;
          }),
        };
      }),
    };
    const nextSheet = nextLogbook.sheets.find((sheet) => sheet.id === activeSheet.id);
    if (!nextSheet) return;
    await saveLogbookNow(nextLogbook, { kind: "sheet", entity: nextSheet });
  }

  async function updateScannerWarningDismissal(dismissed: boolean) {
    const sheet = logbookRef.current.sheets.find(sheet => sheet.id === activeSheet.id);
    if (!sheet || (dismissed && sheet.scannerWarnings?.some(warning => isActionableScannerWarning(warning) && !warning.acknowledgedAt))) return false;
    const nextSheet = { ...sheet, scannerWarningsDismissed: dismissed };
    return saveLogbookNow({ ...logbookRef.current, sheets: logbookRef.current.sheets.map(candidate => candidate.id === sheet.id ? nextSheet : candidate) }, { kind: "sheet", entity: nextSheet });
  }

  async function updateActiveSheetStatus(status: LogSheet["status"]) {
    if (status === "Locked" && (Object.values(lineForms).some(draft => draft.sheetId === activeSheet.id) || activeSheet.lines.some(line => !hasRequiredLogLineFields(line)))) {
      setSaveError(t("details.requiredLineFields"));
      return;
    }
    if (status === "Locked") cancelSheetInlineEdit();
    const nextLogbook = {
      ...logbookRef.current,
      sheets: logbookRef.current.sheets.map((sheet) =>
        sheet.id === activeSheet.id ? { ...sheet, status } : sheet,
      ),
    };
    await saveLogbookNow(nextLogbook, { kind: "sheet", entity: nextLogbook.sheets.find((sheet) => sheet.id === activeSheet.id)! });
  }
  async function updateSheetImage(sheetId: string, image: LogSheet["image"]) {
    const current = logbookRef.current;
    const sheet = current.sheets.find((candidate) => candidate.id === sheetId);
    if (!sheet || sheet.status !== "Draft" || userGroups.includes("demo")) return;
    const updatedSheet = { ...sheet, image, imageId: image?.id };
    await saveLogbookNow({
      ...current,
      sheets: current.sheets.map((candidate) => candidate.id === sheetId ? updatedSheet : candidate),
    }, { kind: "sheet", entity: updatedSheet });
  }
  function startEditingSheetField(
    field: SheetInlineField,
    value: string,
    timezone = timezoneOffsetFromStamp(""),
  ) {
    if (activeSheet.status !== "Draft") return;
    setEditingSheetField(field);
    setSheetInlineDraft(value);
    setSheetInlineTimezoneDraft(timezone);
  }

  function saveSheetInlineField() {
    return saves.run("sheet-inline", () => performSaveSheetInlineField());
  }

  async function performSaveSheetInlineField() {
    if (!editingSheetField || activeSheet.status !== "Draft") return;
    const field = editingSheetField;
    const value = sheetInlineDraft;
    const nextLogbook = {
      ...logbookRef.current,
      sheets: logbookRef.current.sheets.map((sheet) => {
        if (sheet.id !== activeSheet.id) return sheet;
        if (field === "title")
          return { ...sheet, title: value.trim() || "Untitled sheet" };
        if (field === "boatId") return { ...sheet, boatId: value };
        if (field === "from")
          return { ...sheet, route: { ...sheet.route, from: value } };
        if (field === "to")
          return { ...sheet, route: { ...sheet.route, to: value } };
        if (field === "remarks") return { ...sheet, remarks: value };
        if (field === "departed") {
          return {
            ...sheet,
            route: {
              ...sheet.route,
              departed:
                routeStampFromDateTimeLocal(value, sheetInlineTimezoneDraft) || sheet.route.departed,
            },
          };
        }
        return {
          ...sheet,
          route: {
            ...sheet.route,
            arrived: routeStampFromDateTimeLocal(value, sheetInlineTimezoneDraft) || sheet.route.arrived,
          },
        };
      }),
    };
    const saved = await saveLogbookNow(nextLogbook, { kind: "sheet", entity: nextLogbook.sheets.find((sheet) => sheet.id === activeSheet.id)! });
    if (saved) { setEditingSheetField(null); setSheetInlineDraft(""); }
  }

  function cancelSheetInlineEdit() {
    setEditingSheetField(null);
    setSheetInlineDraft("");
    setSheetInlineTimezoneDraft(timezoneOffsetFromStamp(""));
  }

  function cancelSheetEdit() {
    setEditingSheetId(null);
    setSheetForm(sheetDefaults);
    setShowNewSheet(false);
  }

  function saveLineFromFields(draftId: string) {
    return saves.run(`line:${draftId}`, () => performSaveLineFromFields(draftId));
  }

  async function performSaveLineFromFields(draftId: string) {
    if (activeSheet.status === "Locked") return;
    const draft = lineForms[draftId];
    if (!draft || draft.sheetId !== activeSheet.id) return;
    let currentLogbook: PersistedLogbook;
    let previousLine: LogLine | undefined;
    let line: LogLine;
    try {
      const calculatedForm = await recalculateLogLineCourses(draft.form, { boat: activeBoat });
      // Other lines may have saved while a variation lookup was pending.
      currentLogbook = logbookRef.current;
      previousLine = currentLogbook.sheets.find((sheet) => sheet.id === activeSheet.id)?.lines.find((candidate) => candidate.id === draftId);
      line = {
        ...lineFormToLogLine({ ...calculatedForm, time: isoDateTimeWithTimezone(dateTimeLocalFromStamp(draft.form.time), timezoneOffsetFromStamp(draft.form.time)) }),
        ...(draft.isNew ? {} : concurrencyMetadata(previousLine)),
      };
      if (!hasRequiredLogLineFields(line)) { setSaveError(t("details.requiredLineFields")); return false; }
    } catch { setSaveError(t("details.invalidNumber")); return false; }
    const nextLogbook = {
      ...currentLogbook,
      sheets: currentLogbook.sheets.map((sheet) => {
        if (sheet.id !== activeSheet.id) return sheet;
        const lines =
          draft.isNew && !previousLine
            ? [...sheet.lines, line]
            : sheet.lines.map((candidate) =>
                candidate.id === draftId ? line : candidate,
              );
        return withCalculatedSheetMetrics({ ...sheet, lines: sortLogLinesByTime(lines) }, preferences.motionStationaryThresholdNm);
      }),
    };
    const nextSheet = nextLogbook.sheets.find((sheet) => sheet.id === activeSheet.id)!;
    const previousLineIds = currentLogbook.sheets.find((sheet) => sheet.id === activeSheet.id)?.lines.map((candidate) => candidate.id) ?? [];
    const saved = await saveLogbookNow(nextLogbook, { kind: "line", sheetId: activeSheet.id, entity: line, isNew: draft.isNew && !previousLine?.revision, previousLineIds, lineIds: nextSheet.lines.map(candidate => candidate.id) });
    if (saved) setLineForms((current) => {
      if (!current[draftId]) return current;
      // Keep user edits made while saving. Automatic refreshes and equal-value
      // re-renders do not create a new user draft.
      if (logLineInputKey(current[draftId].form) !== logLineInputKey(draft.form)) return { ...current, [draftId]: { ...current[draftId], isNew: false } };
      return Object.fromEntries(Object.entries(current).filter(([id]) => id !== draftId));
    });
    return saved;
  }

  function startEditingLine(line: LogLine) {
    if (activeSheet.status === "Locked") return;
    setLineForms((current) => ({ ...current, [line.id]: { sheetId: activeSheet.id, form: lineToForm(line), isNew: false } }));
  }

  function startAddingLine() {
    if (activeSheet.status === "Locked") return;
    const form = lineDefaultsForActiveSheet();
    const id = createId();
    setLineForms((current) => ({ ...current, [id]: { sheetId: activeSheet.id, form: { ...form, id }, isNew: true } }));
  }

  async function startAddingLineAtCoordinates(coordinate: { latitude: number; longitude: number }, selectedTime?: string) {
    const sheetDate = dateTimeLocalFromStamp(activeSheet.route.departed || activeSheet.route.arrived).slice(0, 10);
    await startAddingSmartLine(coordinate, selectedTime && sheetDate ? `${sheetDate}T${selectedTime}` : undefined);
  }

  async function startAddingSmartLine(coordinate?: { latitude: number; longitude: number }, requestedTime?: string) {
    if (activeSheet.status === "Locked" || smartLineStatus === "loading") return;
    const now = new Date();
    const time = requestedTime ?? dateTimeLocalFromDate(now);
    const timestamp = isoDateTimeWithTimezone(time, timezoneOffsetFromStamp(activeSheet.route.departed));
    const initialFields = coordinate ? calculateSmartNavigationFields(activeSheet.lines, coordinate) : {};
    const draftId = createId();
    setLineForms((current) => ({ ...current, [draftId]: { sheetId: activeSheet.id, isNew: true, form: {
      ...lineDefaultsForActiveSheet(),
      id: draftId,
      ...initialFields,
      time,
      ...(coordinate
        ? {
            latitude: String(Number(coordinate.latitude.toFixed(6))),
            longitude: String(Number(coordinate.longitude.toFixed(6))),
          }
        : {}),
    } } }));
    setSmartLineStatus("loading");
    setSmartLineProgress({ draftId, location: !coordinate, weather: true });
    setSaveError(null);

    try {
      const initialPosition = coordinate ? undefined : await getCurrentPosition();
      const linePosition = coordinate ?? coordinatesFromPosition(initialPosition!);
      const latitude = linePosition.latitude;
      const longitude = linePosition.longitude;
      const latitudeValue = String(Number(latitude.toFixed(6)));
      const longitudeValue = String(Number(longitude.toFixed(6)));
      const navigationFields = calculateSmartNavigationFields(activeSheet.lines, linePosition);
      updateLineForm(draftId, (current) => ({ ...current, ...navigationFields, latitude: latitudeValue, longitude: longitudeValue }));

      setSmartLineProgress(current => current?.draftId === draftId ? { ...current, location: false } : current);
      if (initialPosition) setSmartMotionStatus("tracking");
      const motionPromise = initialPosition ? trackDeviceMotion(sampleFromPosition(initialPosition)) : Promise.resolve({} as Partial<LineForm>);
      const weatherPromise = fetch("/api/meteo/log-line-autofill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          latitude,
          longitude,
          timestamp,
          temperatureUnit: preferences.temperatureUnit,
          windUnit: preferences.windUnit,
          seaUnit: preferences.waterHeightUnit,
          tideUnit: preferences.waterHeightUnit,
        }),
      }).then(async (response) => {
        const payload = await response.json() as Partial<MeteoLogLineAutofill> & { error?: string };
        if (!response.ok) throw new Error(payload.error ?? "Unable to fetch meteo data.");
        updateLineForm(draftId, (current) => ({
          ...current,
          ...(payload.fields ?? {}),
          latitude: latitudeValue,
          longitude: longitudeValue,
          time,
          weatherRemark: formatMeteoWeatherRemark(payload.remarkParts ?? [], t),
        }));
      });

      const settledWeather = weatherPromise.finally(() => {
        setSmartLineProgress(current => current?.draftId === draftId ? { ...current, weather: false } : current);
      });
      const [weatherResult, motionResult] = await Promise.allSettled([settledWeather, motionPromise]);
      setSmartMotionStatus("idle");
      if (motionResult.status === "fulfilled") updateLineForm(draftId, (current) => ({ ...current,
        ...motionResult.value,
        courseOverGround: current.courseFieldSources.courseOverGround !== "calculated" ? current.courseOverGround : motionResult.value.courseOverGround ?? current.courseOverGround,
        courseFieldSources: { ...current.courseFieldSources, ...(motionResult.value.courseOverGround && current.courseFieldSources.courseOverGround === "calculated" ? { courseOverGround: "input" as const } : {}) },
      }));
      if (weatherResult.status === "rejected") throw weatherResult.reason;
      setSmartLineStatus("idle");
      setSmartLineProgress(null);
    } catch {
      setSmartMotionStatus("idle");
      setSmartLineStatus("error");
      setSmartLineProgress(null);
      setSaveError(t("details.addSmartLineError"));
    }
  }

  function lineDefaultsForActiveSheet(): LineForm {
    return {
      ...lineDefaults,
      logNm: previousSheetLogMiles(logbookRef.current.sheets, activeSheet),
    };
  }

  async function deleteLine(lineIdToDelete: string) {
    if (activeSheet.status === "Locked") return;
    const currentLogbook = logbookRef.current;
    await saveLogbookNow({
      ...currentLogbook,
      sheets: currentLogbook.sheets.map((sheet) =>
        sheet.id === activeSheet.id
          ? withCalculatedSheetMetrics({ ...sheet, lines: sheet.lines.filter((line) => line.id !== lineIdToDelete) }, preferences.motionStationaryThresholdNm)
          : sheet,
      ),
    }, { kind: "line-deletion", sheetId: activeSheet.id, id: lineIdToDelete, revision: activeSheet.lines.find(line => line.id === lineIdToDelete)?.revision ?? 0 });
  }

  function updateLineForm(draftId: string, update: LineForm | ((current: LineForm) => LineForm)) {
    setLineForms((current) => current[draftId] ? { ...current, [draftId]: { ...current[draftId], form: typeof update === "function" ? update(current[draftId].form) : update } } : current);
  }

  function cancelLineEdit(draftId: string) {
    setLineForms((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== draftId)));
  }

  async function addTechnicalCheck(value: string) {
    if (activeSheet.status === "Locked") return;
    const technicalCheck = value.trim();
    if (!technicalCheck) return;
    const currentLogbook = logbookRef.current;
    await saveLogbookNow({
      ...currentLogbook,
      sheets: currentLogbook.sheets.map((sheet) =>
        sheet.id === activeSheet.id
          ? { ...sheet, technicalChecks: [...sheet.technicalChecks, { status: "⌛", text: technicalCheck }] }
          : sheet,
      ),
    }, { kind: "sheet", id: activeSheet.id });
  }

  function updateTechnicalCheck(indexToUpdate: number, value: string, status?: string) {
    return saves.run(`technical:${activeSheet.id}:${indexToUpdate}`, () => performUpdateTechnicalCheck(indexToUpdate, value, status));
  }

  async function performUpdateTechnicalCheck(indexToUpdate: number, value: string, status?: string) {
    if (activeSheet.status === "Locked") return;
    const technicalCheck = value.trim();
    const currentLogbook = logbookRef.current;
    return await saveLogbookNow({
      ...currentLogbook,
      sheets: currentLogbook.sheets.map((sheet) => {
        if (sheet.id !== activeSheet.id) return sheet;
        return {
          ...sheet,
          technicalChecks: sheet.technicalChecks
            .map((item, index) => (index === indexToUpdate ? { ...item, text: technicalCheck, status: status ?? item.status } : item))
            .filter((item) => item.text),
        };
      }),
    }, { kind: "sheet", id: activeSheet.id });
  }

  async function deleteTechnicalCheck(indexToDelete: number) {
    if (activeSheet.status === "Locked") return;
    const currentLogbook = logbookRef.current;
    await saveLogbookNow({
      ...currentLogbook,
      sheets: currentLogbook.sheets.map((sheet) =>
        sheet.id === activeSheet.id
          ? { ...sheet, technicalChecks: sheet.technicalChecks.filter((_, index) => index !== indexToDelete) }
          : sheet,
      ),
    }, { kind: "sheet", id: activeSheet.id });
  }

  async function updateEngineHourCounter(engineId: string, boundary: "start" | "end", value?: number) {
    if (activeSheet.status === "Locked") return;
    const currentLogbook = logbookRef.current;
    await saveLogbookNow({
      ...currentLogbook,
      sheets: currentLogbook.sheets.map((sheet) => {
        if (sheet.id !== activeSheet.id) return sheet;
        const reading = { ...(sheet.engineHourCounters?.[engineId] ?? {}) };
        if (value === undefined) delete reading[boundary];
        else reading[boundary] = Math.max(0, value);
        return { ...sheet, engineHourCounters: { ...sheet.engineHourCounters, [engineId]: reading } };
      }),
    }, { kind: "sheet", id: activeSheet.id });
  }

  function saveCrew() {
    return saves.run("crew", () => performSaveCrew());
  }

  async function performSaveCrew() {
    const session = editorSessionRef.current;
    const savedPath = routePath;
    if (selectedCrewIndex !== -1 && !selectedCrew) return;
    const id = selectedCrewIndex === -1 ? createId() : crewForm.id;
    const previousCrew = logbookRef.current.crewMembers.find((candidate) => candidate.id === id);
    const crew = {
      ...previousCrew,
      id,
      name: crewForm.name.trim(),
      nationality: crewForm.nationality,
      role: crewForm.role,
      address: crewForm.address,
      certificate: crewForm.certificate,
      dateOfBirth: crewForm.dateOfBirth,
      placeOfBirth: crewForm.placeOfBirth,
      gender: crewForm.gender,
      identityDocumentType: crewForm.identityDocumentType,
      identityDocumentNumber: crewForm.identityDocumentNumber,
      identityDocumentIssuingDate: crewForm.identityDocumentIssuingDate,
      identityDocumentExpiryDate: crewForm.identityDocumentExpiryDate,
      isPrimary: crewForm.isPrimary,
      image: crewForm.image,
    };
    const currentLogbook = logbookRef.current;
    const nextLogbook = {
      ...currentLogbook,
      crewMembers:
        selectedCrewIndex === -1
          ? [...currentLogbook.crewMembers, crew]
          : currentLogbook.crewMembers.map((candidate) =>
              candidate.id === id ? crew : candidate,
            ),
    };
    if (!(await saveLogbookNow(nextLogbook, { kind: "crew", entity: crew, isNew: selectedCrewIndex === -1 }))) return;
    if (!isCurrentEditor(session, savedPath)) return;
    pushAppPath(modulePath("crew", id));
    setSelectedCrewIndex(nextLogbook.crewMembers.findIndex(member => member.id === id));
    setCrewForm(crewToForm(crew));
  }

  async function addCrewToActiveSheet(crewId: string) {
    if (activeSheet.status === "Locked") return;
    const member = logbookRef.current.crewMembers.find(
      (crew) => crew.id === crewId,
    );
    if (!member) return;
    const nextLogbook = {
      ...logbookRef.current,
      sheets: logbookRef.current.sheets.map((sheet) =>
        sheet.id === activeSheet.id &&
        !sheet.crew.some((crew) => crew.id === crewId)
          ? {
              ...sheet,
              crew: [
                ...sheet.crew,
                {
                  ...member,
                  embarkationDateTime: dateTimeLocalFromStamp(
                    sheet.route.departed,
                  ),
                  embarkationPosition: sheet.route.from,
                  disembarkationDateTime: dateTimeLocalFromStamp(
                    sheet.route.arrived,
                  ),
                  disembarkationPosition: sheet.route.to,
                },
              ],
            }
          : sheet,
      ),
    };
    await saveLogbookNow(nextLogbook, { kind: "sheet", entity: nextLogbook.sheets.find((sheet) => sheet.id === activeSheet.id)! });
  }

  async function updateCrewAssignment(
    index: number,
    field:
      | "embarkationDateTime"
      | "embarkationPosition"
      | "disembarkationDateTime"
      | "disembarkationPosition",
    value: string,
  ) {
    if (activeSheet.status === "Locked") return;
    const nextLogbook = {
      ...logbookRef.current,
      sheets: logbookRef.current.sheets.map((sheet) => {
        if (sheet.id !== activeSheet.id) return sheet;
        return {
          ...sheet,
          crew: sheet.crew.map((crew, crewIndex) =>
            crewIndex === index ? { ...crew, [field]: value } : crew,
          ),
        };
      }),
    };
    await saveLogbookNow(nextLogbook, { kind: "sheet", entity: nextLogbook.sheets.find((sheet) => sheet.id === activeSheet.id)! });
  }

  async function moveCrewOnActiveSheet(index: number, direction: -1 | 1) {
    if (activeSheet.status === "Locked") return;
    const nextLogbook = {
      ...logbookRef.current,
      sheets: logbookRef.current.sheets.map((sheet) => {
        if (sheet.id !== activeSheet.id) return sheet;
        const crew = [...sheet.crew];
        const target = index + direction;
        if (target < 0 || target >= crew.length) return sheet;
        [crew[index], crew[target]] = [crew[target], crew[index]];
        return { ...sheet, crew };
      }),
    };
    await saveLogbookNow(nextLogbook, { kind: "sheet", entity: nextLogbook.sheets.find((sheet) => sheet.id === activeSheet.id)! });
  }

  async function deleteCrewFromActiveSheet(index: number) {
    if (activeSheet.status === "Locked") return;
    const nextLogbook = {
      ...logbookRef.current,
      sheets: logbookRef.current.sheets.map((sheet) => {
        if (sheet.id !== activeSheet.id) return sheet;
        return {
          ...sheet,
          crew: sheet.crew.filter((_, crewIndex) => crewIndex !== index),
        };
      }),
    };
    await saveLogbookNow(nextLogbook, { kind: "sheet", entity: nextLogbook.sheets.find((sheet) => sheet.id === activeSheet.id)! });
  }

  async function deleteSelectedCrew() {
    if (
      !selectedCrew ||
      selectedCrew.isPrimary ||
      selectedCrew.id === "me" ||
      crewAssignments.find((entry) => entry.member.id === selectedCrew.id)
        ?.sheets.length
    )
      return;
    const nextCrewMembers = logbookRef.current.crewMembers.filter(
      (crew) => crew.id !== selectedCrew.id,
    );
    if (
      !(await saveLogbookNow({
        ...logbookRef.current,
        crewMembers: nextCrewMembers,
      }, { kind: "deletion", entityKind: "crew", id: selectedCrew.id, revision: selectedCrew.revision ?? 0 }))
    )
      return;
    if (window.location.pathname === routePath) navigate("crew");
  }

  function cancelCrewEdit() {
    navigate("crew");
  }

  function openOnboardingTask(taskId: OnboardingTaskId) {
    if (taskId === "verify_email") navigate("profile");
    else if (taskId === "read_compliance") navigate("compliance");
    else if (taskId === "complete_primary_crew") {
      const meIndex = Math.max(logbookRef.current.crewMembers.findIndex((crew) => crew.isPrimary), 0);
      navigate("crew", logbookRef.current.crewMembers[meIndex]?.id);
    } else if (taskId === "personalize_view") navigate("profile");
    else if (taskId === "create_first_boat") navigate("boats");
    else if (taskId === "create_first_logsheet") navigate("logbooks");
  }

  async function updateName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProfileError(null);
    setProfileMessage(null);
    const response = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "name", ...nameForm }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      name?: string;
      error?: string;
    };
    if (!response.ok) {
      setProfileError(payload.error ?? t("profile.unableUpdateName"));
      return;
    }
    setAccountName(payload.name ?? nameForm.name);
    setNameForm({ name: payload.name ?? nameForm.name, currentPassword: "" });
    setProfileMessage(t("profile.usernameUpdated"));
  }

  async function updateEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProfileError(null);
    setProfileMessage(null);
    const response = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "email", ...emailForm }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      email?: string;
      emailVerified?: boolean;
      error?: string;
    };
    if (!response.ok) {
      setProfileError(payload.error ?? t("profile.unableUpdateEmail"));
      return;
    }
    setAccountEmail(payload.email ?? emailForm.email);
    setIsAccountEmailVerified(payload.emailVerified ?? false);
    setEmailForm({
      email: payload.email ?? emailForm.email,
      currentPassword: "",
    });
    setProfileMessage(t("profile.emailUpdatedLogin"));
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProfileError(null);
    setProfileMessage(null);
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setProfileError(t("profile.newPasswordsMismatch"));
      return;
    }
    const response = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "password",
        currentPassword: passwordForm.currentPassword,
        newPassword: passwordForm.newPassword,
      }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    if (!response.ok) {
      setProfileError(payload.error ?? t("profile.unableUpdatePassword"));
      return;
    }
    setPasswordForm({
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    });
    setProfileMessage(t("profile.passwordUpdated"));
  }

  function addAdminUserGroup(userId: string) {
    const draft = groupDrafts[userId]?.trim();
    if (!draft) return;
    const group = draft.toLowerCase().replace(/\s+/g, "-");
    setAdminUsers((users) =>
      users.map((user) =>
        user.id === userId && !user.groups.includes(group)
          ? {
              ...user,
              groups: [...user.groups, group].sort((a, b) =>
                a.localeCompare(b),
              ),
            }
          : user,
      ),
    );
    setGroupDrafts((drafts) => ({ ...drafts, [userId]: "" }));
  }

  function canRemoveAdminUserGroup(targetUserId: string, group: string) {
    return !(targetUserId === userId && group === "admin");
  }

  function removeAdminUserGroup(targetUserId: string, group: string) {
    if (!canRemoveAdminUserGroup(targetUserId, group)) return;
    setAdminUsers((users) =>
      users.map((user) =>
        user.id === targetUserId
          ? {
              ...user,
              groups: user.groups.filter((candidate) => candidate !== group),
            }
          : user,
      ),
    );
  }

  function handleGroupDraftKeyDown(
    event: React.KeyboardEvent<HTMLInputElement>,
    userId: string,
  ) {
    if (event.key !== "Enter" && event.key !== ",") return;
    event.preventDefault();
    addAdminUserGroup(userId);
  }

  async function saveAdminUserGroups(userId: string, groupsText: string) {
    setAdminError(null);
    setAdminMessage(null);
    const groups = groupsText
      .split(",")
      .map((group) => group.trim())
      .filter(Boolean);
    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, groups }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      user?: AdminUser;
      groups?: string[];
      error?: string;
    };
    if (!response.ok) {
      setAdminError(payload.error ?? t("admin.unableSaveGroups"));
      return;
    }
    if (payload.user)
      setAdminUsers((users) =>
        users.map((user) =>
          user.id === payload.user?.id ? payload.user : user,
        ),
      );
    setKnownGroups(payload.groups ?? groups);
    setAdminMessage(t("admin.groupsSaved"));
  }

  async function deleteAdminUser(targetUser: AdminUser) {
    setAdminError(null);
    setAdminMessage(null);
    const confirmationName = window.prompt(
      `${t("admin.confirmDeletePromptPrefix")} ${targetUser.name} ${t("admin.confirmDeletePromptSuffix")}`,
    );
    if (confirmationName === null) return;
    if (confirmationName !== targetUser.name) {
      setAdminError(t("admin.confirmDeleteUsername"));
      return;
    }
    const response = await fetch("/api/admin/users", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: targetUser.id, confirmationName }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    if (!response.ok) {
      setAdminError(payload.error ?? t("admin.unableDeleteUser"));
      return;
    }
    setAdminUsers((users) => users.filter((user) => user.id !== targetUser.id));
    setAdminMessage(`${t("admin.deletedUser")} ${targetUser.name}.`);
  }

  async function deleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProfileError(null);
    setProfileMessage(null);
    if (deleteForm.confirmation !== "DELETE") {
      setProfileError(t("profile.confirmDeleteQuoted"));
      return;
    }
    const response = await fetch("/api/profile", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword: deleteForm.currentPassword }),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    if (!response.ok) {
      setProfileError(payload.error ?? t("profile.unableDeleteAccount"));
      return;
    }
    await signOut({ redirect: false });
    router.push("/register");
    router.refresh();
  }

  async function resetDemoData() {
    setProfileError(null);
    setProfileMessage(null);
    const response = await fetch("/api/demo-reset", { method: "POST" }).catch(() => undefined);
    const payload = (await response?.json().catch(() => ({})) ?? {}) as { logbook?: PersistedLogbook; error?: string };
    if (!response?.ok || !payload.logbook) {
      setProfileError(payload.error ?? t("profile.demoResetError"));
      return false;
    }

    const resetLogbook = payload.logbook;
    const firstBoat = resetLogbook.boats[0] ?? emptyBoat;
    const firstSheet = resetLogbook.sheets[0] ?? emptySheet;
    logbookRef.current = resetLogbook;
    pendingMutationsRef.current.clear();
    failedMutationsRef.current.clear();
    mutationQueuesRef.current.clear();
    lineMutationQueueRef.current.clear();
    setLogbook(resetLogbook);
    setActiveSheetId(firstSheet.id);
    setSelectedBoatId(firstBoat.id);
    setScannerBoatId(firstBoat.id);
    setSheetForm(firstSheet.id ? sheetToForm(firstSheet) : defaultSheetForm(firstBoat.id));
    setBoatForm(firstBoat.id ? boatToForm(firstBoat) : defaultBoatForm);
    setCrewForm(crewToForm(resetLogbook.crewMembers[0] ?? defaultCrewForm));
    setEditingBoatId(null);
    setEditingSheetId(null);
    setLineForms({});
    setTechnicalDrafts({});
    setSelectedCrewIndex(resetLogbook.crewMembers.length ? 0 : -2);
    setProfileMessage(t("profile.demoResetSuccess"));
    return true;
  }

  return (
    <SavingContext.Provider value={saves.pending}><DateTimeFormatProvider dateFormat={preferences.dateFormat} timeFormat={preferences.timeFormat}>
      <main
      className="app-shell"
      data-theme={theme}
      data-nav={isNavSlim ? "slim" : "full"}
    >
      <ModalLayer className="notification-stack">
        <NotificationBanner message={profileMessage} onDismiss={setProfileMessage} />
        <NotificationBanner message={profileError} onDismiss={setProfileError} kind="error" />
        <NotificationBanner message={saveError} onDismiss={setSaveError} kind="error" />
        <NotificationBanner message={adminMessage} onDismiss={setAdminMessage} />
        <NotificationBanner message={adminError} onDismiss={setAdminError} kind="error" />
      </ModalLayer>
      <ModuleTabs
        activeModule={activeModule}
        onSelectModule={(module) => navigate(module)}
        onOpenProfile={() => navigate("profile")}
        theme={theme}
        onLocaleChange={(language) => { void updatePreferences({ language }); }}
        onToggleTheme={() => updatePreferences({ theme: theme === "dark" ? "light" : "dark" })}
        userEmail={accountEmail || userEmail}
        userName={accountName || userName}
        userGroups={userGroups}
        userAvatar={profileAvatar}
        isNavSlim={isNavSlim}
        onToggleNavSlim={() => updatePreferences({ isNavSlim: !isNavSlim })}
        onLogout={logout}
        isLoggingOut={isLoggingOut}
      />
      <section className="app-content" data-backend-ready={isBackendReady} aria-busy={!isBackendReady} inert={!isBackendReady}>
        {activeModule === "dashboard" && (
          <DashboardPage
            boats={logbook.boats}
            stats={stats}
            turnState={logbook.turnState}
            now={turnClock}
            onOpenTurns={(id) => navigate("turns", id)}
            sheets={logbook.sheets}
            language={preferences.language}
            onOpenCompliance={() => navigate("compliance")}
            onboardingChecklist={!isOnboardingComplete ? (
              <OnboardingChecklist
                completion={onboardingCompletion}
                manualCompletedTasks={onboardingCompletedTasks}
                onManualCompletedTasksChange={updateOnboardingCompletedTasks}
                onOpenTask={openOnboardingTask}
                isSaving={isSavingOnboarding}
                compact
              />
            ) : null}
          />
        )}

        <section className="workspace module-workspace">
          {activeModule === "turns" && <TurnsPage key={routePath} logbook={logbook} turnId={routeFromPathname(routePath).itemId} now={turnClock} threshold={preferences.motionStationaryThresholdNm} onSheets={openTurnSheets} onSheet={id => navigate("details",id)} onMutate={mutateTurn} />}
          {activeModule === "logbooks" && (
            <LogbookListPage
              threshold={preferences.motionStationaryThresholdNm}
              turnFilterId={turnFilterId}
              onTurnFilterChange={setTurnFilterId}
              overviewState={sheetOverviewState}
              onOpenSequence={(ids, state) => { setSheetNavigationIds(ids); setSheetOverviewState(state); }}
              isDemo={userGroups.includes("demo")}
              onDemoFeatureBlocked={setDemoRestrictedFeature}
              activeBoat={activeBoat}
              scannerBoatId={effectiveScannerBoatId}
              selectedScannerFiles={selectedScannerFiles}
              isScanning={isScanning}
              scannerError={scannerError}
              isScannerPrivacyConfirmed={isScannerPrivacyConfirmed}
              calculateSheetSummary={(sheet) => calculateSheetSummary(sheet, preferences.motionStationaryThresholdNm)}
              logbook={logbook}
              boatFilterId={logsheetBoatFilterId}
              onBoatFilterChange={setLogsheetBoatFilterId}
              navigate={navigate}
              onScanFilesSelected={selectScannerFiles}
              onScannerUploadConfirmed={createSheetFromScan}
              onScannerUploadCanceled={cancelScannerUpload}
              onScannerBoatChange={setScannerBoatId}
              onCreateBoatRequested={() => navigate("boats", "new")}
              defaultPageSize={preferences.defaultPageSize}
              onPrintSheet={(sheetId) => setPrintTarget({ mode: "filled", sheetId, showCourseColumns: preferences.showCourseConversionTable })}
              onPrintEmptySheet={() => setPrintTarget({ mode: "empty", showCourseColumns: preferences.showCourseConversionTable })}
            />
          )}

          {activeModule === "details" && editorRoutePath === routePath && (
            <>
            <div className="turn-actions sheet-turn-markers">{turnPortions(activeSheet,logbook.turnState ?? emptyTurnState()).map(portion => <button type="button" className="edit-chip turn-marker" key={portion.turnId} onClick={() => navigate("turns",portion.turnId)}><Image src="/icons/icon_turn.svg" alt="" width={20} height={20} />{logbook.turnState?.turns.find(turn => turn.id === portion.turnId)?.name || t("turns.unnamed")} {portion.partial && `· ${t("turns.partial")}`}</button>)}</div>
            <LogbookDetailsPage
              key={routePath}
              previousSheetId={sheetNavigationIndex > 0 ? navigationIds[sheetNavigationIndex - 1] : undefined}
              nextSheetId={sheetNavigationIndex >= 0 ? navigationIds[sheetNavigationIndex + 1] : undefined}
              onNavigateSheet={navigateAdjacentSheet}
              updateScannerWarningDismissal={updateScannerWarningDismissal}
              isDemo={userGroups.includes("demo")}
              onDemoFeatureBlocked={setDemoRestrictedFeature}
              isBackendReady={isBackendReady}
              showNewSheet={showNewSheet}
              editingSheetId={editingSheetId}
              saveSheet={saveSheet}
              sheetForm={sheetForm}
              setSheetForm={setSheetForm}
              logbook={logbook}
              navigate={navigate}
              cancelSheetEdit={cancelSheetEdit}
              activeSheet={activeSheet}
              hasSelectedSheet={logbook.sheets.some((sheet) => sheet.id === activeSheetId)}
              userId={userId}
              renderInlineTextField={renderInlineTextField}
              isActiveSheetLocked={isActiveSheetLocked}
              updateActiveSheetStatus={updateActiveSheetStatus}
              updateSheetImage={updateSheetImage}
              updateActiveSheetShare={updateActiveSheetShare}
              deleteActiveSheet={deleteActiveSheet}
              updateScannerWarningAcknowledgment={updateScannerWarningAcknowledgment}
              renderInlineBoatField={renderInlineBoatField}
              activeBoat={activeBoat}
              renderInlineDateField={renderInlineDateField}
              activeSheetSummary={activeSheetSummary}
              showCourseColumns={showCourseColumns}
              coordinateFormat={preferences.coordinateFormat}
              onShowCourseColumnsChange={updateShowCourseColumnsDisplay}
              startAddingLine={startAddingLine}
              startAddingLineAtCoordinates={startAddingLineAtCoordinates}
              startAddingSmartLine={startAddingSmartLine}
              smartLineProgress={smartLineProgress}
              smartLineStatus={smartLineStatus}
              smartMotionStatus={smartMotionStatus}
              lineForms={Object.fromEntries(Object.entries(lineForms).filter(([, draft]) => draft.sheetId === activeSheet.id))}
              setLineForm={updateLineForm}
              saveLineFromFields={saveLineFromFields}
              cancelLineEdit={cancelLineEdit}
              startEditingLine={startEditingLine}
              deleteLine={deleteLine}
              updateCrewAssignment={updateCrewAssignment}
              moveCrewOnActiveSheet={moveCrewOnActiveSheet}
              deleteCrewFromActiveSheet={deleteCrewFromActiveSheet}
              addCrewToActiveSheet={addCrewToActiveSheet}
              addTechnicalCheck={addTechnicalCheck}
              updateTechnicalCheck={updateTechnicalCheck}
              deleteTechnicalCheck={deleteTechnicalCheck}
              updateEngineHourCounter={updateEngineHourCounter}
              technicalDraft={technicalDrafts[activeSheet.id] ?? { newCheck: "", checks: {} }}
              setTechnicalDraft={(update: (current: TechnicalLogDraft) => TechnicalLogDraft) => {
                const sheetId = activeSheet.id;
                setTechnicalDrafts(current => ({ ...current, [sheetId]: update(current[sheetId] ?? { newCheck: "", checks: {} }) }));
              }}
              technicalCheckSuggestions={technicalCheckSuggestions}
              onPrintSheet={() => setPrintTarget({ mode: "filled", sheetId: activeSheet.id, showCourseColumns })}
            />
            </>
          )}

          {activeModule === "boats" && (
            <BoatManagerPage
              editorKey={routePath}
              isEditorReady={editorRoutePath === routePath}
              isDemo={userGroups.includes("demo")}
              onDemoFeatureBlocked={setDemoRestrictedFeature}
              logbook={logbook}
              selectedBoat={selectedBoat}
              setBoatForm={setBoatForm}
              showBoatManager={showBoatManager}
              boatForm={boatForm}
              saveBoat={saveBoat}
              editingBoatId={editingBoatId}
              cancelBoatEdit={cancelBoatEdit}
              deleteSelectedBoat={deleteSelectedBoat}
              setSelectedBoatArchived={setSelectedBoatArchived}
              showSelectedBoatLogsheets={showSelectedBoatLogsheets}
              pushAppPath={pushAppPath}
              defaultPageSize={preferences.defaultPageSize}
            />
          )}

          {activeModule === "crew" && (
            <CrewManagerPage
              editorKey={routePath}
              isEditorReady={editorRoutePath === routePath}
              isDemo={userGroups.includes("demo")}
              onDemoFeatureBlocked={setDemoRestrictedFeature}
              selectedCrewIndex={selectedCrewIndex}
              pushAppPath={pushAppPath}
              saveCrew={saveCrew}
              cancelCrewEdit={cancelCrewEdit}
              deleteSelectedCrew={deleteSelectedCrew}
              crewForm={crewForm}
              setCrewForm={setCrewForm}
              crewAssignments={crewAssignments}
              logbook={logbook}
              motionStationaryThresholdNm={preferences.motionStationaryThresholdNm}
              defaultPageSize={preferences.defaultPageSize}
            />
          )}

          {activeModule === "users" && (
            <UserListPage users={directoryUsers} defaultPageSize={preferences.defaultPageSize} />
          )}

          {activeModule === "profile" && (
            <ProfilePage
              logout={logout}
              isLoggingOut={isLoggingOut}
              accountName={accountName}
              accountEmail={accountEmail}
              isAccountEmailVerified={isAccountEmailVerified}
              userGroups={userGroups}
              setProfileError={setProfileError}
              avatar={profileAvatar}
              setAvatar={setProfileAvatar}
              hasUploadedAvatar={hasUploadedAvatar}
              setHasUploadedAvatar={setHasUploadedAvatar}
              updateName={updateName}
              updateEmail={updateEmail}
              updatePassword={updatePassword}
              resetDemoData={resetDemoData}
              deleteAccount={deleteAccount}
              navigate={navigate}
              theme={theme}
              preferences={preferences}
              updateViewPreferences={updatePreferences}
              onboardingChecklist={
                <OnboardingChecklist
                  completion={onboardingCompletion}
                  manualCompletedTasks={onboardingCompletedTasks}
                  onManualCompletedTasksChange={updateOnboardingCompletedTasks}
                  onOpenTask={openOnboardingTask}
                  isSaving={isSavingOnboarding}
                />
              }
              logbook={logbook}
              activeBoat={activeBoat}
              nameForm={nameForm}
              setNameForm={setNameForm}
              emailForm={emailForm}
              setEmailForm={setEmailForm}
              passwordForm={passwordForm}
              setPasswordForm={setPasswordForm}
              deleteForm={deleteForm}
              setDeleteForm={setDeleteForm}
            />
          )}

          {activeModule === "changelog" && <ChangelogPage locale={preferences.language} />}

          {activeModule === "admin" && isAdmin && (
            <section className="module-panel" aria-label={t("admin.aria")}>
              <div className="page-heading">
                <div>
                  <h1>{t("admin.title")}</h1>
                  <p>{t("admin.subtitle")}</p>
                </div>
                <button
                  className="secondary-action"
                  type="button"
                  onClick={loadAdminUsers}
                >
                  {t("admin.refreshUsers")}
                </button>
              </div>
              <article className="table-card admin-users-table-card">
                <div className="table-header">
                  <div>
                    <p className="eyebrow">{t("admin.tagStyleGroups")}</p>
                    <h3>{t("users.title")}</h3>
                    <p>
                      {t("admin.existingGroups")}:{" "}
                      {knownGroups.length ? knownGroups.join(", ") : t("admin.noneYet")}
                    </p>
                  </div>
                  <ListSearch value={adminList.query} onChange={adminList.setQuery} />
                </div>
                <div className="table-scroll admin-users-table-scroll">
                  <table className="logbook-table admin-users-table">
                    <thead>
                      <tr>
                        <SortableColumnHeader columnKey="name" activeKey={adminList.sort.key} direction={adminList.sort.direction} onSort={adminList.setSortKey}>{t("users.username")}</SortableColumnHeader>
                        <SortableColumnHeader columnKey="email" activeKey={adminList.sort.key} direction={adminList.sort.direction} onSort={adminList.setSortKey}>{t("auth.email")}</SortableColumnHeader>
                        <SortableColumnHeader columnKey="groups" activeKey={adminList.sort.key} direction={adminList.sort.direction} onSort={adminList.setSortKey}>{t("admin.groups")}</SortableColumnHeader>
                        <th></th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {adminList.pageItems.map((user) => (
                        <tr key={user.id}>
                          <td>{user.name}</td>
                          <td>{user.email}</td>
                          <td>
                            <div
                              className="tag-editor"
                              aria-label={`${t("admin.groupsFor")} ${user.email}`}
                            >
                              {user.groups.length > 0 && (
                                <div className="tag-editor-tags">
                                  {user.groups.map((group) => (
                                    <span key={group}>
                                      {group}
                                      <button
                                        type="button"
                                        aria-label={`${t("admin.removeGroup")} ${group} ${t("admin.from")} ${user.email}`}
                                        disabled={
                                          !canRemoveAdminUserGroup(
                                            user.id,
                                            group,
                                          )
                                        }
                                        title={
                                          !canRemoveAdminUserGroup(
                                            user.id,
                                            group,
                                          )
                                            ? t("admin.cannotRemoveOwnAdmin")
                                            : undefined
                                        }
                                        onClick={() =>
                                          removeAdminUserGroup(user.id, group)
                                        }
                                      >
                                        ×
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              )}
                              <div className="tag-editor-add">
                                <input
                                  aria-label={`${t("admin.addGroupFor")} ${user.email}`}
                                  list="known-groups"
                                  placeholder={t("admin.groupPlaceholder")}
                                  value={groupDrafts[user.id] ?? ""}
                                  onChange={(event) =>
                                    setGroupDrafts((drafts) => ({
                                      ...drafts,
                                      [user.id]: event.target.value,
                                    }))
                                  }
                                  onKeyDown={(event) =>
                                    handleGroupDraftKeyDown(event, user.id)
                                  }
                                />
                                <button
                                  type="button"
                                  className="edit-chip"
                                  onClick={() => addAdminUserGroup(user.id)}
                                >
                                  {t("admin.add")}
                                </button>
                              </div>
                            </div>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="edit-chip"
                              onClick={() =>
                                saveAdminUserGroups(
                                  user.id,
                                  user.groups.join(", "),
                                )
                              }
                            >
                              {t("admin.save")}
                            </button>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="ghost-button"
                              disabled={user.id === userId}
                              title={
                                user.id === userId
                                  ? t("admin.deleteOwnOnProfile")
                                  : undefined
                              }
                              onClick={() => deleteAdminUser(user)}
                            >
                              {t("admin.delete")}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ListPagination list={adminList} />
                <datalist id="known-groups">
                  {knownGroups.map((group) => (
                    <option key={group} value={group} />
                  ))}
                </datalist>
              </article>
            </section>
          )}

          {activeModule === "compliance" && <CompliancePage countryCode={preferences.countryCode} language={preferences.language} sheets={logbook.sheets} boats={logbook.boats} />}
        </section>
      </section>
      </main>
      {demoRestrictedFeature && (
        <ModalLayer className="share-logsheet-modal" role="dialog" aria-modal="true" aria-labelledby="demo-feature-title">
          <div className="share-logsheet-panel">
            <div className="share-logsheet-heading">
              <h2 id="demo-feature-title">{t("demoLimits.title")}</h2>
              <button className="edit-chip" type="button" onClick={() => setDemoRestrictedFeature(null)}>{t("demoLimits.close")}</button>
            </div>
            <p>{t(`demoLimits.${demoRestrictedFeature}` as TranslationKey)}</p>
            <p>{t("demoLimits.register")}</p>
            <div className="inline-edit-actions">
              <button type="button" className="primary-action" onClick={() => window.location.assign("/register")}>{t("demoLimits.createAccount")}</button>
            </div>
          </div>
        </ModalLayer>
      )}
      <div className="print-only print-root" aria-hidden={!printTarget}>
        {printTarget?.mode === "empty" ? (
          <LogSheetPrintView mode="empty" boat={printBoat} avatar={preferences.showAvatarOnPrint ? profileAvatar : undefined} showCourseColumns={printTarget?.showCourseColumns ?? preferences.showCourseConversionTable} />
        ) : printSheet ? (
          <LogSheetPrintView mode="filled" sheet={printSheet} boat={printBoat} summary={printSummary} avatar={preferences.showAvatarOnPrint ? profileAvatar : undefined} showCourseColumns={printTarget?.showCourseColumns ?? preferences.showCourseConversionTable} />
        ) : null}
      </div>
    </DateTimeFormatProvider></SavingContext.Provider>
  );
}


function dateTimeLocalFromDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

function coordinatesFromPosition(position: GeolocationPosition) {
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
  };
}

function sampleFromPosition(position: GeolocationPosition): TimedCoordinate {
  return { ...coordinatesFromPosition(position), timestamp: position.timestamp };
}

// A longer baseline makes the bearing much less sensitive to normal GPS jitter,
// especially around the one-knot lower limit where the device moves slowly.
const minimumMotionTrackingWindowMs = 12_000;
const maximumMotionTrackingWindowMs = 30_000;

function trackDeviceMotion(initial: TimedCoordinate, timeoutMs = maximumMotionTrackingWindowMs) {
  return new Promise<Partial<LineForm>>((resolve) => {
    if (!navigator.geolocation) return resolve({});
    let settled = false;
    const finish = (fields: Partial<LineForm> = {}) => {
      if (settled) return;
      settled = true;
      navigator.geolocation.clearWatch(watchId);
      window.clearTimeout(timeoutId);
      resolve(fields);
    };
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const sample = sampleFromPosition(position);
        if (sample.timestamp - initial.timestamp < minimumMotionTrackingWindowMs) return;
        const fields = calculateTrackedMotionFields(initial, sample);
        if (fields.speedKn) finish(fields);
      },
      () => finish(),
      { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs },
    );
    const timeoutId = window.setTimeout(() => finish(), timeoutMs);
  });
}

function getCurrentPosition() {
  return new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Geolocation is not available."));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, maximumAge: 0, timeout: 10_000 });
  });
}

function formatMeteoWeatherRemark(parts: MeteoSourceRemarkPart[], translate: (key: TranslationKey) => string) {
  return parts.map((part) => {
    const fields = humanList(part.fields.map((field) => translate(`meteo.field.${field}` as TranslationKey)));
    const provider = part.provenance.providerLabel ?? part.provenance.provider;
    const sourceType = translate(`meteo.sourceType.${part.provenance.sourceType}` as TranslationKey);
    const station = part.provenance.station?.id ? ` · ${part.provenance.station.id}` : "";
    const distance = typeof part.provenance.station?.distanceNm === "number" ? ` · ${part.provenance.station.distanceNm.toFixed(1)} NM` : "";
    return `${fields}: ${provider}${station}${distance} · ${sourceType}`;
  }).join("; ") + (parts.some((part) => part.provenance.provider === "open-meteo") ? ` ${OPEN_METEO_CREDIT}` : "");
}

function humanList(items: string[]) {
  if (items.length <= 2) return items.join(", ");
  return `${items.slice(0, -1).join(", ")}, ${items[items.length - 1]}`;
}
