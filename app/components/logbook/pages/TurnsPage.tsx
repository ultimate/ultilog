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
  const suggestionReason = (reason: "crew" | "boat" | "gap") => t(
    reason === "crew" ? "turns.suggestion" : reason === "boat" ? "turns.boatChange" : "turns.gap",
  );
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
                      <input aria-label={t("turns.name")} autoFocus maxLength={200} disabled={saving} value={operation.name}
                        onChange={(event) => setOperation({ ...operation, name: event.target.value, automatic: false })} />
                    </h2>
                    <label>
                      <input type="checkbox" disabled={saving} checked={Boolean(operation.automatic)}
                        onChange={(event) => setOperation({ ...operation, automatic: event.target.checked })} />
                      {t("turns.suggested")}
                    </label>
                    {error && <p role="alert">{error}</p>}
                    <div className="turn-actions">
                      <button className="primary-action" type="submit" disabled={saving}>{t("common.save")}</button>
                      <button className="edit-chip" type="button" disabled={saving} onClick={() => setOperation(null)}>{t("turns.cancel")}</button>
                    </div>
                  </form>
                ) : (
                <h2 id={`turn-heading-${turn.id}`}>
                  <button
                    type="button"
                    className="turn-title-button"
                    aria-expanded={expanded.has(turn.id)}
                    aria-controls={`turn-details-${turn.id}`}
                    onClick={() => toggleTurn(turn.id)}
                  >
                    <span>{turn.name || t("turns.unnamed")}</span>
                    <span aria-hidden="true">
                      {expanded.has(turn.id) ? "▾" : "▸"}
                    </span>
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
                <p>
                  {[
                    ...new Set(
                      turn.portions.map(
                        (part) =>
                          logbook.boats.find(
                            (boat) =>
                              boat.id ===
                              logbook.sheets.find(
                                (sheet) => sheet.id === part.sheetId,
                              )?.boatId,
                          )?.name,
                      ),
                    ),
                  ].join(", ")}
                </p>
                <p>
                  {t("crew.logSheets")}: {turn.portions.length} ·{" "}
                  {t("turns.crew")}: {turn.crewIds.length} ·{" "}
                  {formatMiles(turn.totals.totalMiles)} nm ·{" "}
                  {formatLogSheetDuration(turn.totals.durationMinutes)}
                </p>
                {turn.portions.some(
                  (part) => part.estimated || part.estimatedCrew,
                ) && <p className="status-pill">{t("turns.estimated")}</p>}
                <div className="turn-actions">
                  <button
                    className="edit-chip"
                    type="button"
                    onClick={() => onSheets(turn.id)}
                  >
                    {t("turns.viewSheets")}
                  </button>
                  <button
                    className="edit-chip"
                    type="button"
                    onClick={() =>
                      begin({
                        action: "rename",
                        turnId: turn.id,
                        name: turn.name,
                      })
                    }
                  >
                    {t("turns.rename")}
                  </button>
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
                {expanded.has(turn.id) && (
                  <div id={`turn-details-${turn.id}`} className="turn-details">
                    <p>
                      {t("turns.crew")}: {crewNames(turn.crewIds)}
                    </p>
                    <dl className="turn-totals">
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
                        <div key={key}>
                          <dt>{t(`turns.${key}`)}</dt>
                          <dd>{Number(turn.totals[key].toFixed(2))}</dd>
                        </div>
                      ))}
                    </dl>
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
                              {part.partial && ` · ${t("turns.partial")}`}
                            </small>
                            {(part.estimated || part.estimatedCrew) && (
                              <small>{t("turns.estimated")}</small>
                            )}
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
                {splitSuggestions.map((suggestion) => {
                  const sheet = logbook.sheets.find((sheet) => sheet.id === suggestion.sheetId);
                  return <label className="turn-suggestion" key={suggestion.key}>
                    <input type="radio" name="split-boundary" value={suggestion.key}
                      checked={splitChoice === suggestion.key} onChange={() => setSplitChoice(suggestion.key)} />
                    <span>
                      <strong>{suggestion.reasons.map(suggestionReason).join(" · ")}</strong>
                      <span className="turn-choice-detail">{localDateTime(suggestion.at)}</span>
                      <span className="turn-choice-detail">{sheet?.title}</span>
                      {suggestion.leaving.length > 0 && <span className="turn-choice-detail">{t("turns.leaving")}: {crewNames(suggestion.leaving)}</span>}
                      {suggestion.joining.length > 0 && <span className="turn-choice-detail">{t("turns.joining")}: {crewNames(suggestion.joining)}</span>}
                    </span>
                  </label>;
                })}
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
