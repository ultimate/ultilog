import { SaveButton } from "../SaveButton";
import { turnLocalTime, turnSheetOffset, turnSheetTime } from "../../../domain/logbook/turn-timezone";
import { useState, useEffect, useRef } from "react";
import type { PersistedLogbook } from "../../../models/logbook";
import { emptyTurnState, type TurnAction } from "../../../models/turn";
import {
  applyTurnAction,
  describeTurns,
  sheetInterval,
  turnSuggestions,
  turnTime,
} from "../../../domain/logbook/turns";
import { useI18n } from "../../../lib/i18n";
import { useDateTimeFormat } from "../../../lib/DateTimeFormatProvider";
import { formatLogSheetDuration } from "../../../domain/logbook/sheet-metrics";
import { formatMiles } from "../../../lib/format-number";

export function TurnsPage({
  logbook,
  turnId,
  now,
  threshold,
  onSheets,
  onSheet,
  onMutate,
}: {
  logbook: PersistedLogbook;
  turnId?: string;
  now: number;
  threshold: number;
  onSheets: (id: string) => void;
  onSheet: (id: string) => void;
  onMutate: (action: TurnAction) => Promise<void>;
}) {
  const { t } = useI18n();
  const { formatDateTime } = useDateTimeFormat();
  const localDateTime = (at: string, edge: "start" | "end" = "start", sheets = logbook.sheets) => {
    const local = turnSheetTime(sheets, at, edge);
    return `${formatDateTime(local)} (UTC${local.slice(-6)})`;
  };
  const state = logbook.turnState ?? emptyTurnState();
  const descriptions = describeTurns(logbook.sheets, state, now, threshold);
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(turnId ? [turnId] : []),
  );
  function toggleTurn(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function beginMerge(
    earlier: (typeof descriptions)[number] | undefined,
    later: (typeof descriptions)[number] | undefined,
  ) {
    if (!earlier || !later) return;
    begin({
      action: "merge",
      turnId: earlier.id,
      nextId: later.id,
      name:
        earlier.nameMode === "manual"
          ? earlier.name
          : later.nameMode === "manual"
            ? later.name
            : "",
      automatic: earlier.nameMode !== "manual" && later.nameMode !== "manual",
    });
  }
  const [operation, setOperation] = useState<TurnAction | null>(null);
  const [editOffset, setEditOffset] = useState("+00:00");
  const [choosingSplit, setChoosingSplit] = useState(false);
  const [splitChoice, setSplitChoice] = useState<string | null>(null);
  const editor = useRef<HTMLElement>(null);
  const isEditing = operation !== null && operation.action !== "rename";
  useEffect(() => {
    if (isEditing)
      editor.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [isEditing]);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const begin = (action: TurnAction) => {
    setChoosingSplit(action.action === "split");
    setSplitChoice(null);
    if (action.action === "split" || action.action === "boundary")
      setEditOffset(turnSheetOffset(logbook.sheets, action.at));
    setOperation(action);
    setPreview(false);
    setError("");
  };
  const crewNames = (ids: string[]) =>
    ids
      .map(
        (id) =>
          logbook.crewMembers.find((member) => member.id === id)?.name ?? "",
      )
      .filter(Boolean)
      .join(", ");
  async function save() {
    if (!operation) return;
    setSaving(true);
    setError("");
    try {
      await onMutate(operation);
      setOperation(null);
      setPreview(false);
      if (
        operation.action === "merge" ||
        operation.action === "split" ||
        operation.action === "boundary"
      )
        setExpanded((current) => new Set([...current, operation.turnId]));
    } catch {
      setError(t("turns.error"));
    } finally {
      setSaving(false);
    }
  }
  const splitTurn = operation?.action === "split" ? descriptions.find((turn) => turn.id === operation.turnId) : undefined;
  const splitSuggestions = splitTurn ? turnSuggestions(logbook.sheets, state).filter((suggestion) =>
    turnTime(suggestion.at) > turnTime(splitTurn.start) && turnTime(suggestion.at) < turnTime(splitTurn.through),
  ) : [];
  const selectedSplitSuggestion = splitSuggestions.find((item) => item.key === splitChoice);
  const canContinueSplit = splitChoice === "custom" || Boolean(selectedSplitSuggestion);
  let proposed: ReturnType<typeof describeTurns> | undefined;
  let previewError = "";
  if (preview && operation) {
    try {
      proposed = describeTurns(
        logbook.sheets,
        applyTurnAction(logbook.sheets, state, operation, threshold),
        now,
        threshold,
      );
    } catch {
      previewError = t("turns.error");
    }
  }
  return (
    <section className="module-panel turns-page">
      <div className="page-heading">
        <h1>{t("nav.turns")}</h1>
      </div>
      {logbook.sheets.some((sheet) => !sheetInterval(sheet)) && (
        <p>{t("turns.unassigned")}</p>
      )}
      {!descriptions.length && (
        <p className="empty-state">{t("turns.empty")}</p>
      )}
      <div className="turn-cards">
        {descriptions
          .slice()
          .reverse()
          .map((turn) => {
            const index = descriptions.findIndex(
                (candidate) => candidate.id === turn.id,
              ),
              next = descriptions[index + 1],
              previous = descriptions[index - 1];
            return (
              <article
                className="info-card turn-card"
                key={turn.id}
                data-turn-id={turn.id}
                aria-labelledby={`turn-heading-${turn.id}`}
              >
                {operation?.action === "rename" && operation.turnId === turn.id ? (
                  <form className="turn-name-editor" onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                  }} onKeyDown={(event) => {
                    if (event.key === "Escape" && !saving) {
                      event.preventDefault();
                      setOperation(null);
                    }
                  }}>
                    <h2 id={`turn-heading-${turn.id}`}>
                      <span className="inline-value-editor inline-value-editor-title">
                        <input aria-label={t("turns.name")} autoFocus maxLength={200} disabled={saving} value={operation.name}
                          onChange={(event) => setOperation({ ...operation, name: event.target.value, automatic: false })} />
                        <span className="inline-value-actions">
                          <SaveButton saveKey="turn-rename" type="submit" disabled={saving} aria-label={t("details.approveChange")}>✅</SaveButton>
                          <button type="button" disabled={saving} aria-label={t("details.cancelChange")} onClick={() => setOperation(null)}>❎</button>
                        </span>
                      </span>
                    </h2>
                    <label>
                      <input type="checkbox" disabled={saving} checked={Boolean(operation.automatic)}
                        onChange={(event) => setOperation({ ...operation, automatic: event.target.checked })} />
                      {t("turns.suggested")}
                    </label>
                    {error && <p role="alert">{error}</p>}
                  </form>
                ) : (
                <h2 id={`turn-heading-${turn.id}`}>
                  <button
                    type="button"
                    className="inline-value-button turn-title-button"
                    title={t("turns.rename")}
                    disabled={saving}
                    onClick={() => begin({ action: "rename", turnId: turn.id, name: turn.name })}
                  >
                    <span>{turn.name || t("turns.unnamed")}</span>
                  </button>
                </h2>
                )}
                <p>
                  {localDateTime(turn.start)} — {t("turns.through")}{" "}
                  {localDateTime(turn.through, "end")}{" "}
                  {turn.ongoing && (
                    <span className="status-pill turn-ongoing">
                      {t("turns.ongoing")}
                    </span>
                  )}
                </p>
                <dl className="turn-summary">
                  <div className="turn-info-group">
                    <dt>{t("turns.boatsLabel")}:</dt>
                    <dd>{[...new Set(turn.portions.map((part) => {
                      const sheet = logbook.sheets.find((sheet) => sheet.id === part.sheetId);
                      return logbook.boats.find((boat) => boat.id === sheet?.boatId)?.name;
                    }).filter(Boolean))].join(", ") || "—"}</dd>
                  </div>
                  <div className="turn-info-group turn-crew-info">
                    <dt>{t("turns.crew")}:</dt>
                    <dd>{turn.crewIds.length}{crewNames(turn.crewIds) && ` – ${crewNames(turn.crewIds)}`}
                      {turn.portions.some((part) => part.estimatedCrew) && <span className="status-pill turn-estimate-marker">{t("turns.estimated")}</span>}
                    </dd>
                  </div>
                  <div className="turn-info-group turn-mileage-info">
                    <dt>{t("turns.mileageLabel")}:</dt>
                    <dd>
                      <span>{t("turns.totalLabel")}: {formatMiles(turn.totals.totalMiles)} nm</span>{" · "}
                      <span>{t("details.sail")}: {formatMiles(turn.totals.sailMiles)} nm</span>{" · "}
                      <span>{t("details.motor")}: {formatMiles(turn.totals.motorMiles)} nm</span>
                      {turn.portions.some((part) => part.estimatedMileage) && <span className="status-pill turn-estimate-marker">{t("turns.estimated")}</span>}
                    </dd>
                  </div>
                  <div className="turn-info-group turn-duration-info">
                    <dt>{t("details.duration")}:</dt>
                    <dd>
                      <span>{t("turns.recordedTime")}: {formatLogSheetDuration(turn.totals.durationMinutes)}</span>{" · "}
                      <span>{t("dashboard.inMotion")}: {formatLogSheetDuration(turn.totals.motionDurationMinutes)}</span>{" · "}
                      <span>{t("turns.motorHours")}: {formatLogSheetDuration(turn.totals.motorHours * 60)}</span>
                      {turn.portions.some((part) => part.estimatedDuration) && <span className="status-pill turn-estimate-marker">{t("turns.estimated")}</span>}
                    </dd>
                  </div>
                </dl>
                <div className="turn-actions">
                  <button
                    className="edit-chip"
                    type="button"
                    onClick={() =>
                      begin({
                        action: "split",
                        turnId: turn.id,
                        at: new Date(
                          turnTime(turn.start) +
                            (turnTime(turn.through) - turnTime(turn.start)) / 2,
                        ).toISOString(),
                      })
                    }
                  >
                    {t("turns.split")}
                  </button>
                  {index > 0 && (
                    <button
                      className="edit-chip"
                      type="button"
                      onClick={() =>
                        begin({
                          action: "boundary",
                          turnId: turn.id,
                          at: turn.start,
                        })
                      }
                    >
                      {t("turns.boundary")}
                    </button>
                  )}
                  <button
                    className="edit-chip"
                    type="button"
                    disabled={!previous || saving}
                    onClick={() => beginMerge(previous, turn)}
                  >
                    {t("turns.mergePrevious")}
                  </button>
                  <button
                    className="edit-chip"
                    type="button"
                    disabled={!next || saving}
                    onClick={() => beginMerge(turn, next)}
                  >
                    {t("turns.merge")}
                  </button>
                </div>
                <div className="turn-sheets-row">
                  <span>{t("crew.logSheets")}: {turn.portions.length}</span>
                  <button type="button" className="edit-chip icon-chip" aria-label={t("turns.viewSheets")} title={t("turns.viewSheets")} onClick={() => onSheets(turn.id)}>↗</button>
                  <button type="button" className="edit-chip icon-chip turn-expand-button"
                    aria-label={t(expanded.has(turn.id) ? "turns.collapse" : "turns.expand")}
                    title={t(expanded.has(turn.id) ? "turns.collapse" : "turns.expand")}
                    aria-expanded={expanded.has(turn.id)} aria-controls={`turn-details-${turn.id}`}
                    onClick={() => toggleTurn(turn.id)}>{expanded.has(turn.id) ? "▾" : "▸"}</button>
                </div>
                {expanded.has(turn.id) && (
                  <div id={`turn-details-${turn.id}`} className="turn-details">
                    <ul className="stack-list">
                      {turn.portions.map((part) => {
                        const sheet = logbook.sheets.find(
                          (sheet) => sheet.id === part.sheetId,
                        )!;
                        return (
                          <li key={part.sheetId}>
                            <button
                              type="button"
                              className="turn-sheet-button"
                              onClick={() => onSheet(sheet.id)}
                            >
                              {sheet.title}
                            </button>
                            <small>
                              {localDateTime(part.start, "start", [sheet])} —{" "}
                              {localDateTime(part.end, "end", [sheet])} ·{" "}
                              {formatMiles(part.totalMiles)} nm{" "}
                              {part.estimatedMileage && <span className="status-pill turn-estimate-marker">{t("turns.estimated")}</span>}
                              {part.partial && ` · ${t("turns.partial")}`}
                            </small>
                            {part.review && (
                              <strong>{t("turns.review")}</strong>
                            )}
                            {(part.partial || part.review) && (
                              <button
                                className="edit-chip"
                                type="button"
                                onClick={() =>
                                  begin({
                                    action: "correct",
                                    sheetId: sheet.id,
                                    portions: descriptions
                                      .flatMap((turn) => turn.portions)
                                      .filter(
                                        (portion) =>
                                          portion.sheetId === sheet.id,
                                      )
                                      .map(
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
                                      ),
                                  })
                                }
                              >
                                {t("turns.correct")}
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </article>
            );
          })}
      </div>
      {operation && operation.action !== "rename" && (
        <section
          ref={editor}
          className="info-card turn-editor"
          aria-label={t("turns.preview")}
        >
          {choosingSplit && operation.action === "split" ? (
            <form onSubmit={(event) => {
              event.preventDefault();
              if (!canContinueSplit) return;
              const at = selectedSplitSuggestion?.at ?? operation.at;
              setOperation({ ...operation, at });
              setEditOffset(turnSheetOffset(logbook.sheets, at));
              setChoosingSplit(false);
              setPreview(false);
            }}>
              <fieldset className="turn-split-choices">
                <legend>{t("turns.splitChoices")}</legend>
                {!splitSuggestions.length && <p>{t("turns.noSuggestions")}</p>}
                {splitSuggestions.length > 0 && <div className="turn-split-table-scroll">
                  <table className="turn-split-table" aria-label={t("turns.splitChoices")}>
                    <thead><tr>
                      <th scope="col">{t("turns.selectorColumn")}</th>
                      <th scope="col">{t("turns.dateTimeColumn")}</th>
                      <th scope="col">{t("turns.sheetColumn")}</th>
                      <th scope="col">{t("turns.reasonColumn")}</th>
                    </tr></thead>
                    <tbody>{splitSuggestions.map((suggestion) => {
                      const sheet = logbook.sheets.find((sheet) => sheet.id === suggestion.sheetId);
                      const reasons = [
                        ...(suggestion.reasons.includes("boat") ? [t("turns.boatChange")] : []),
                        ...(suggestion.joining.length ? [`${t("turns.suggestionJoining")}: ${crewNames(suggestion.joining)}`] : []),
                        ...(suggestion.leaving.length ? [`${t("turns.suggestionLeaving")}: ${crewNames(suggestion.leaving)}`] : []),
                        ...(suggestion.reasons.includes("gap") ? [t("turns.gap")] : []),
                      ];
                      return <tr className="turn-suggestion" key={suggestion.key}>
                        <td><input type="radio" name="split-boundary" value={suggestion.key}
                          aria-label={[localDateTime(suggestion.at), sheet?.title, ...reasons].filter(Boolean).join(" · ")}
                          checked={splitChoice === suggestion.key} onChange={() => setSplitChoice(suggestion.key)} /></td>
                        <td>{localDateTime(suggestion.at)}</td>
                        <td>{sheet?.title}</td>
                        <td><ul>{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul></td>
                      </tr>;
                    })}</tbody>
                  </table>
                </div>}
                <label className="turn-custom-split">
                  <input type="radio" name="split-boundary" value="custom"
                    checked={splitChoice === "custom"} onChange={() => setSplitChoice("custom")} />
                  {t("turns.customSplit")}
                </label>
              </fieldset>
              <div className="turn-actions">
                <button className="primary-action" type="submit" disabled={!canContinueSplit}>{t("turns.continue")}</button>
                <button className="edit-chip" type="button" onClick={() => setOperation(null)}>{t("turns.cancel")}</button>
              </div>
            </form>
          ) : (<>
            {operation.action === "split" && <button className="edit-chip" type="button" disabled={saving}
              onClick={() => { setChoosingSplit(true); setPreview(false); }}>{t("turns.changeChoice")}</button>}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (preview && !previewError) void save();
              else setPreview(true);
            }}
          >
            {operation.action === "merge" && (
              <>
                <label>
                  {t("turns.name")}
                  <input
                    maxLength={200}
                    value={operation.name}
                    onChange={(event) => {
                      setOperation({
                        ...operation,
                        name: event.target.value,
                        automatic: false,
                      });
                      setPreview(false);
                    }}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={Boolean(operation.automatic)}
                    onChange={(event) => {
                      setOperation({
                        ...operation,
                        automatic: event.target.checked,
                      });
                      setPreview(false);
                    }}
                  />
                  {t("turns.suggested")}
                </label>
              </>
            )}
            {(operation.action === "split" ||
              operation.action === "boundary") && (
              <label>
                {t("turns.timezone")} (UTC{editOffset})
                <input
                  required
                  type="datetime-local"
                  value={turnLocalTime(operation.at, editOffset).slice(0, 16)}
                  onChange={(event) => {
                    if (event.target.value)
                      setOperation({
                        ...operation,
                        at: new Date(event.target.value + ":00" + editOffset).toISOString(),
                      });
                    setPreview(false);
                  }}
                />
              </label>
            )}
            {operation.action === "correct" && (
              <>
                <p>{t("turns.allocationHelp")}</p>
                {operation.portions.map((part, index) => (
                  <fieldset key={part.turnId}>
                    <legend>
                      {state.turns.find((turn) => turn.id === part.turnId)
                        ?.name || t("turns.unnamed")}
                    </legend>
                    {(
                      [
                        "totalMiles",
                        "sailMiles",
                        "motorMiles",
                        "durationMinutes",
                        "motionDurationMinutes",
                        "motorHours",
                      ] as const
                    ).map((key) => (
                      <label key={key}>
                        {t(`turns.${key}`)}
                        <input
                          type="number"
                          min="0"
                          step="any"
                          required
                          value={part[key]}
                          onChange={(event) => {
                            const portions = structuredClone(
                              operation.portions,
                            );
                            portions[index][key] = Number(event.target.value);
                            setOperation({ ...operation, portions });
                            setPreview(false);
                          }}
                        />
                      </label>
                    ))}
                    <div>
                      {t("turns.crew")}
                      {logbook.sheets
                        .find((sheet) => sheet.id === operation.sheetId)
                        ?.crew.map((member) => (
                          <label key={member.id}>
                            <input
                              type="checkbox"
                              checked={part.crewIds.includes(member.id)}
                              onChange={(event) => {
                                const portions = structuredClone(
                                  operation.portions,
                                );
                                portions[index].crewIds = event.target.checked
                                  ? [...part.crewIds, member.id]
                                  : part.crewIds.filter(
                                      (id) => id !== member.id,
                                    );
                                setOperation({ ...operation, portions });
                                setPreview(false);
                              }}
                            />
                            {member.name}
                          </label>
                        ))}
                    </div>
                  </fieldset>
                ))}
              </>
            )}
            {preview && (
              <div aria-live="polite">
                {previewError ? (
                  <p role="alert">{previewError}</p>
                ) : (
                  proposed
                    ?.filter((turn) =>
                      operation.action === "correct"
                        ? turn.portions.some(
                            (part) => part.sheetId === operation.sheetId,
                          )
                        : operation.action === "split" ||
                            operation.action === "merge" ||
                            operation.action === "boundary"
                          ? turn.id === operation.turnId ||
                            (operation.action === "boundary" &&
                              turn.id ===
                                state.turns[
                                  state.turns.findIndex(
                                    (item) => item.id === operation.turnId,
                                  ) - 1
                                ]?.id) ||
                            (operation.action === "split" &&
                              turnTime(turn.start) === turnTime(operation.at))
                          : true,
                    )
                    .map((turn) => (
                      <p key={turn.id}>
                        {turn.name || t("turns.unnamed")} ·{" "}
                        {localDateTime(turn.start)} —{" "}
                        {localDateTime(turn.through, "end")} · {turn.portions.length}{" "}
                        {t("crew.logSheets")} · {crewNames(turn.crewIds)} ·{" "}
                        {formatMiles(turn.totals.totalMiles)} nm ·{" "}
                        {formatLogSheetDuration(turn.totals.durationMinutes)}
                      </p>
                    ))
                )}
              </div>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="turn-actions">
              <button
                className="primary-action"
                type="submit"
                disabled={saving || Boolean(previewError)}
              >
                {preview ? t("turns.apply") : t("turns.preview")}
              </button>
              <button
                className="edit-chip"
                type="button"
                disabled={saving}
                onClick={() => setOperation(null)}
              >
                {t("turns.cancel")}
              </button>
            </div>
          </form>
          </>)}
        </section>
      )}
    </section>
  );
}
