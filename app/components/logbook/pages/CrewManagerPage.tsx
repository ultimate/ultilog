import { describeTurns, sheetInterval, turnTime } from "../../../domain/logbook/turns";
import { turnSheetTime } from "../../../domain/logbook/turn-timezone";
import { emptyTurnState } from "../../../models/turn";
import { SaveButton } from "../SaveButton";
import { useEditorRequest } from "../use-editor-request";
import { PreferenceDateInput } from "../PreferenceDateInput";
import { EntityImage } from "../EntityImage";
import { useI18n } from "../../../lib/i18n";
import { useDateTimeFormat } from "../../../lib/DateTimeFormatProvider";
import { useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import type {
  CrewForm,
  LogSheet,
  PersistedLogbook,
} from "../../../models/logbook";
import { sheetListDate } from "../date-utils";
import { modulePath, uploadStoredImage } from "../persistence";
import { ManagerShell } from "../../managers/ManagerShell";
import { fileToStoredImage } from "../image-utils";
import { ListPagination, ListSearch, useSortableList } from "../SortableList";

type CrewAssignment = {
  member: PersistedLogbook["crewMembers"][number];
  sheets: { sheet: LogSheet; isSkipper: boolean }[];
};
type CrewManagerPageProps = Record<string, any>;

export function CrewManagerPage(props: CrewManagerPageProps) {
  const { t } = useI18n();
  const beginImageRequest = useEditorRequest(props.editorKey);
  const { formatDateRange } = useDateTimeFormat();
  const {
    selectedCrewIndex,
    pushAppPath,
    saveCrew,
    cancelCrewEdit,
    deleteSelectedCrew,
  } = props;
  const crewForm = props.crewForm as CrewForm;
  const crewAssignments = props.crewAssignments as CrewAssignment[];
  const logbook = props.logbook as PersistedLogbook;
  const setCrewForm = props.setCrewForm as Dispatch<SetStateAction<CrewForm>>;
  const isDemo = Boolean(props.isDemo);
  const onDemoFeatureBlocked = props.onDemoFeatureBlocked as (feature: "images") => void;
  const imageInputRef = useRef<HTMLInputElement>(null);
  const columns = useMemo(() => [
    { key: "name", value: (person: PersistedLogbook["crewMembers"][number]) => person.name },
    { key: "nationality", value: (person: PersistedLogbook["crewMembers"][number]) => person.nationality },
    { key: "role", value: (person: PersistedLogbook["crewMembers"][number]) => person.role },
    { key: "address", value: (person: PersistedLogbook["crewMembers"][number]) => person.address },
    { key: "certificate", value: (person: PersistedLogbook["crewMembers"][number]) => person.certificate },
  ], []);
  const turns = useMemo(() => describeTurns(logbook.sheets, logbook.turnState ?? emptyTurnState(), undefined, props.motionStationaryThresholdNm), [logbook.sheets, logbook.turnState, props.motionStationaryThresholdNm]);
  const selectedAssignments = crewAssignments.find((entry) => entry.member.id === crewForm.id)?.sheets ?? [];
  const participatingTurns = turns
    .filter((turn) => turn.crewIds.includes(crewForm.id))
    .slice()
    .sort((a, b) => turnTime(a.start) - turnTime(b.start));
  const undatedAssignments = selectedAssignments.filter(({ sheet }) => !sheetInterval(sheet));
  const renderSheet = ({ sheet, isSkipper, start = sheet.route.departed, end = sheet.route.arrived }: CrewAssignment["sheets"][number] & { start?: string; end?: string }) => (
    <li key={sheet.id}>
      <strong>
        {isSkipper ? `⭐ ${t("crew.skipper")} · ` : `${t("crew.label")} · `}
        {sheet.title}
      </strong>
      <small>{formatDateRange(sheetListDate(start), sheetListDate(end, true))}</small>
    </li>
  );
  const counts = (id: string) => `${t("crew.logSheets")}: ${logbook.sheets.filter(sheet => sheet.crew.some(member => member.id === id)).length} · ${t("turns.shared")}: ${turns.filter(turn => turn.crewIds.includes(id)).length}`;
  const list = useSortableList(logbook.crewMembers, columns, props.defaultPageSize as number, "name");

  return (
    <section className="sheet-detail module-panel">
      <ManagerShell
        title={t("crew.title")}
        newLabel={t("crew.new")}
        onNew={() => pushAppPath(modulePath("crew", "new"))}
        list={
          <>
          <ListSearch value={list.query} onChange={list.setQuery} />
          <div className="manager-list-sort">
            <label>{t("list.sortBy")} <select value={list.sort.key} onChange={(event) => list.setSortKey(event.target.value)}>{columns.map((column) => <option key={column.key} value={column.key}>{t(column.key === "name" ? "common.name" : `crew.${column.key}` as any)}</option>)}</select></label>
            <button type="button" className="edit-chip" onClick={() => list.setSortKey(list.sort.key)} aria-label={t("list.toggleDirection")}>{list.sort.direction === "ascending" ? "▲" : "▼"}</button>
          </div>
          <ul className="manager-list">
            {list.pageItems.map((person) => {
              const index = logbook.crewMembers.findIndex((candidate) => candidate.id === person.id);
              return (
              <li key={person.id}>
                <button
                  type="button"
                  className={index === selectedCrewIndex ? "active" : ""}
                  onClick={() => {
                    pushAppPath(modulePath("crew", person.id));
                  }}
                >
                  <EntityImage
                    image={person.image}
                    entityType="crew"
                    alt={`${person.name} avatar`}
                    variant="list"
                  />
                  <span>
                    <strong>
                      {person.isPrimary ? "⭐ " : ""}
                      {person.name}
                    </strong>
                    <small>{person.role || t("crew.member")}</small><small>{counts(person.id)}</small>
                  </span>
                </button>
              </li>
            );
            })}
          </ul>
          <ListPagination list={list} />
          </>
        }
        form={
          props.isEditorReady !== false && selectedCrewIndex >= -1 ? (
          <form
            key={props.editorKey}
            className="inline-edit-grid"
            onSubmit={async (event) => {
              event.preventDefault();
              await saveCrew();
            }}
          >
            <p className="eyebrow">
              {selectedCrewIndex < 0
                ? t("crew.newProfile")
                : crewForm.isPrimary
                  ? t("crew.thisIsMe")
                  : t("crew.profile")}
            </p>
            <label>
              {t("common.name")}
              <input
                required
                value={crewForm.name}
                onChange={(e) =>
                  setCrewForm({ ...crewForm, name: e.target.value })
                }
              />
            </label>
            <label>
              {t("crew.nationality")}
              <input
                value={crewForm.nationality}
                onChange={(e) =>
                  setCrewForm({ ...crewForm, nationality: e.target.value })
                }
              />
            </label>
            <label>
              {t("crew.role")}
              <input
                value={crewForm.role}
                onChange={(e) =>
                  setCrewForm({ ...crewForm, role: e.target.value })
                }
              />
            </label>
            <label>
              {t("crew.address")}
              <input
                value={crewForm.address ?? ""}
                onChange={(e) =>
                  setCrewForm({ ...crewForm, address: e.target.value })
                }
              />
            </label>
            <label className="wide-field">
              {t("crew.certificate")}
              <input
                value={crewForm.certificate ?? ""}
                onChange={(e) =>
                  setCrewForm({ ...crewForm, certificate: e.target.value })
                }
              />
            </label>
            <label>
              {t("crew.dateOfBirth")}
              <PreferenceDateInput aria-label={t("crew.dateOfBirth")} value={crewForm.dateOfBirth ?? ""} onChange={(e) => setCrewForm({ ...crewForm, dateOfBirth: e.target.value })} />
            </label>
            <label>
              {t("crew.placeOfBirth")}
              <input value={crewForm.placeOfBirth ?? ""} onChange={(e) => setCrewForm({ ...crewForm, placeOfBirth: e.target.value })} />
            </label>
            <label>
              {t("crew.gender")}
              <select value={crewForm.gender ?? ""} onChange={(e) => setCrewForm({ ...crewForm, gender: e.target.value })}>
                <option value="">{t("crew.genderUnspecified")}</option>
                <option value="female">{t("crew.genderFemale")}</option>
                <option value="male">{t("crew.genderMale")}</option>
                <option value="diverse">{t("crew.genderDiverse")}</option>
              </select>
            </label>
            <div />
            <p className="eyebrow wide-field">{t("crew.identityDocument")}</p>
            <label>
              {t("crew.identityDocumentType")}
              <input value={crewForm.identityDocumentType ?? ""} onChange={(e) => setCrewForm({ ...crewForm, identityDocumentType: e.target.value })} />
            </label>
            <label>
              {t("crew.identityDocumentNumber")}
              <input value={crewForm.identityDocumentNumber ?? ""} onChange={(e) => setCrewForm({ ...crewForm, identityDocumentNumber: e.target.value })} />
            </label>
            <label>
              {t("crew.identityDocumentIssuingDate")}
              <PreferenceDateInput aria-label={t("crew.identityDocumentIssuingDate")} value={crewForm.identityDocumentIssuingDate ?? ""} onChange={(e) => setCrewForm({ ...crewForm, identityDocumentIssuingDate: e.target.value })} />
            </label>
            <label>
              {t("crew.identityDocumentExpiryDate")}
              <PreferenceDateInput aria-label={t("crew.identityDocumentExpiryDate")} value={crewForm.identityDocumentExpiryDate ?? ""} onChange={(e) => setCrewForm({ ...crewForm, identityDocumentExpiryDate: e.target.value })} />
            </label>

            <div className="image-form-field wide-field">
              <p className="eyebrow">Image</p>
              <div className="image-preview-frame">
                <EntityImage
                  image={crewForm.image}
                  entityType="crew"
                  alt={`${crewForm.name || t("crew.newProfile")} preview`}
                  variant="preview"
                />
              </div>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                className="visually-hidden-file-input"
                onChange={async (e) => {
                  const input = e.currentTarget;
                  const file = input.files?.[0];
                  if (!file) return;
                  const isCurrent = beginImageRequest();
                  try {
                    const image = await uploadStoredImage(await fileToStoredImage(file));
                    if (isCurrent()) setCrewForm((current) => ({ ...current, image }));
                  } catch (error) {
                    if (isCurrent()) alert(error instanceof Error ? error.message : "Image could not be processed.");
                  } finally {
                    input.value = "";
                  }
                }}
              />
              <div className="image-actions">
                <button type="button" className="ghost-button" onClick={() => isDemo ? onDemoFeatureBlocked("images") : imageInputRef.current?.click()}>
                  {crewForm.image ? "Change image" : "Upload image"}
                </button>
                {crewForm.image ? (
                  <button type="button" className="ghost-button" onClick={() => { beginImageRequest(); setCrewForm((current) => ({ ...current, image: undefined })); }}>
                    Remove image
                  </button>
                ) : null}
              </div>
              {crewForm.image ? <small>{crewForm.image.width} × {crewForm.image.height} · {crewForm.image.mimeType}</small> : null}
            </div>
            <article className="info-card wide-field">
              <h3>{t("turns.shared")}</h3><p>{counts(crewForm.id)}</p>
              {participatingTurns.length === 0 && <p className="empty-state">{t("turns.empty")}</p>}
              {participatingTurns.map((turn) => {
                const participatingPortions = turn.portions.filter((portion) => portion.crewIds.includes(crewForm.id));
                const sheets = participatingPortions.flatMap((portion) => {
                  const sheet = logbook.sheets.find((candidate) => candidate.id === portion.sheetId);
                  return sheet ? [{ sheet, isSkipper: selectedAssignments.find((assignment) => assignment.sheet.id === sheet.id)?.isSkipper ?? false, start: turnSheetTime([sheet], portion.start), end: turnSheetTime([sheet], portion.end, "end") }] : [];
                }).sort((a, b) => (sheetInterval(a.sheet)?.start ?? 0) - (sheetInterval(b.sheet)?.start ?? 0) || a.sheet.id.localeCompare(b.sheet.id));
                return (
                  <details key={turn.id}>
                    <summary>
                      <strong>{turn.name || t("turns.unnamed")}</strong>
                      {" · "}{formatDateRange(sheetListDate(turnSheetTime(logbook.sheets, turn.start)), sheetListDate(turnSheetTime(logbook.sheets, turn.through, "end"), true))}
                      {" · "}{sheets.length} {t("crew.logSheets")}
                    </summary>
                    <ul className="stack-list">{sheets.map(renderSheet)}</ul>
                  </details>
                );
              })}
              {undatedAssignments.length > 0 && <>
                <p>{t("crew.unassignedSheets")}</p>
                <ul className="stack-list">{undatedAssignments.map(renderSheet)}</ul>
              </>}
            </article>
            <div className="inline-edit-actions">
              <SaveButton saveKey="crew" type="submit">{t("crew.save")}</SaveButton>
              <button
                type="button"
                className="ghost-button"
                onClick={cancelCrewEdit}
              >
                Cancel
              </button>
              {selectedCrewIndex >= 0 && <button
                type="button"
                className="ghost-button"
                disabled={
                  crewForm.isPrimary ||
                  crewForm.id === "me" ||
                  Boolean(
                    crewAssignments.find(
                      (entry) => entry.member.id === crewForm.id,
                    )?.sheets.length,
                  )
                }
                onClick={deleteSelectedCrew}
              >
                Delete
              </button>}
            </div>
          </form>
          ) : (
            <p className="empty-state">{t("common.selectEntry")}</p>
          )
        }
      />
    </section>
  );
}
