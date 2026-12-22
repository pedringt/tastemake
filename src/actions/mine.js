import { resetState, restoreStateFromBackupText, state } from "../state.js";
import { applySearchAction } from "../model/search.js";
import { clearStatement } from "../model/statements.js";
import { removeBlindSpot } from "../model/blindspots.js";
import { AREAS } from "../model/taste.js";
import { EXCLUDABLE_GENRES, addExclusion, makeExclusion, removeExclusion } from "../model/exclusions.js";
import { backupFileName, buildBackup, buildHtmlExport, htmlFileName, setAsideFileName } from "../model/export.js";
import { discardSetAsideCopy, readSetAsideCopy } from "../persistence.js";

// ---- My Tastemake (#8) ----

function downloadText(filename, type, text) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}


export function openMine(navigate) {
  if (state.screen !== "mine") state.mineReturn = state.screen;
  navigate("mine");
}

function mineNeverFocusAfter(rowEl) {
  const next = rowEl?.nextElementSibling ?? rowEl?.previousElementSibling;
  return next?.dataset.mineNeverRow ? `[data-mine-never-remove="${next.dataset.mineNeverRow}"]` : null;
}

// #48: adding a creator by name from My Tastemake.
export function handleMineSubmit(event, { render, restoreFocus, announce }) {
  const form = event.target.closest("[data-mine-never-form]");
  if (!form) return;
  event.preventDefault();
  const input = form.querySelector("input[name=creator]");
  const exclusion = makeExclusion("creator", input?.value ?? "");
  if (!exclusion) {
    announce("Type at least three letters of a name.");
    return;
  }
  addExclusion(state, exclusion);
  render();
  restoreFocus("#mine-never-creator");
  announce(`Tastemake won’t recommend anything by ${exclusion.label} in new sets.`);
}

export function mineRemoveFocusAfter(rowEl) {
  const next = rowEl?.nextElementSibling ?? rowEl?.previousElementSibling;
  // Dec 21 QA (TM-19): a rating row's buttons sit inside its closed "Change", which can't take focus, so
  // the neighbouring row's Change itself is the target.
  if (next?.dataset.mineId) return `[data-mine-id="${next.dataset.mineId}"] :is(.mine-row-edit > summary, .mine-row > .mine-actions .mine-action)`;
  if (next?.dataset.mineSaid) return `[data-mine-said="${next.dataset.mineSaid}"] .mine-action`;
  if (next?.dataset.mineBlind) return `[data-mine-blind="${next.dataset.mineBlind}"] .mine-action`;
  return null;
}

// Item corrections, removing a pattern statement or blind spot, and the two-step reset
// confirmation. The caller (app.js) has already scoped this to state.screen === "mine".
export function handleMineClick(event, { render, updateStepper, restoreFocus, announce, navigate, canAccess }) {
  const button = event.target.closest("button");
  if (!button) return;

  if (button.dataset.mineExport === "html") {
    downloadText(htmlFileName(), "text/html;charset=utf-8", buildHtmlExport(state));
    announce("Downloaded a readable HTML copy of your Tastemake data.");
    return;
  }

  if (button.dataset.mineExport === "backup") {
    downloadText(backupFileName(), "application/json;charset=utf-8", JSON.stringify(buildBackup(state), null, 2));
    announce("Downloaded your Tastemake backup.");
    return;
  }

  // #348 follow-up: the original of saved data that couldn't be read (persistence.js).
  if (button.dataset.setAside) {
    const step = button.dataset.setAside;
    const copy = readSetAsideCopy();
    if (step === "download") {
      if (copy) downloadText(setAsideFileName(), "application/json;charset=utf-8", copy.raw);
      announce(copy ? "Downloaded the set-aside data." : "There is no set-aside data.");
      return;
    }
    if (step === "confirm") {
      discardSetAsideCopy();
      state.setAsideDiscardArmed = false;
      render();
      restoreFocus('[data-mine-export="backup"]');
      announce("The set-aside data was discarded.");
      return;
    }
    state.setAsideDiscardArmed = step === "arm";
    render();
    restoreFocus(step === "arm" ? '[data-set-aside="cancel"]' : '[data-set-aside="arm"]');
    announce(step === "arm" ? "Discard the set-aside data? It can't be recovered afterward." : "Nothing was discarded.");
    return;
  }

  if (button.dataset.mineRestore) {
    document.querySelector("[data-mine-restore-file]")?.click();
    return;
  }

  if (button.dataset.mineItem) {
    const id = button.dataset.mineItem;
    const item = state.feedbackByRecommendation[id]?.item;
    if (!item) return;
    const selector = button.dataset.mineAction === "remove"
      ? mineRemoveFocusAfter(button.closest(".mine-row"))
      : `[data-mine-item="${id}"][data-mine-action="${button.dataset.mineAction}"]`;
    const message = applySearchAction(state, item, button.dataset.mineAction);
    if (!message) return;
    render();
    updateStepper();
    restoreFocus(selector);
    announce(message);
    return;
  }

  if (button.dataset.mineSaidRemove) {
    const selector = mineRemoveFocusAfter(button.closest(".mine-row"));
    const message = clearStatement(state, button.dataset.mineSaidRemove);
    render();
    restoreFocus(selector);
    if (message) announce(message);
    return;
  }

  if (button.dataset.mineBlindRemove) {
    const id = button.dataset.mineBlindRemove;
    const title = state.feedbackByRecommendation[id]?.item.title ?? "That pick";
    const selector = mineRemoveFocusAfter(button.closest(".mine-row"));
    removeBlindSpot(state, id);
    render();
    restoreFocus(selector);
    announce(`${title}: what you told it it got wrong was removed.`);
    return;
  }

  if (button.dataset.mineReset) {
    const step = button.dataset.mineReset;
    if (step === "confirm") {
      resetState();
      state.resetArmed = false;
      state.setupReturn = "favorites";
      navigate("setup");
      announce("Started over. Your taste data and setup were cleared. Your look stayed the same.");
      return;
    }
    state.resetArmed = step === "arm";
    render();
    restoreFocus(step === "arm" ? '[data-mine-reset="cancel"]' : '[data-mine-reset="arm"]');
    announce(step === "arm" ? "Are you sure? This clears everything you told Tastemake." : "Nothing was cleared.");
    return;
  }

  if (button.dataset.mineNeverRemove) {
    const id = button.dataset.mineNeverRemove;
    const label = (state.exclusions ?? []).find((e) => e.id === id)?.label ?? "That";
    const selector = mineNeverFocusAfter(button.closest(".mine-never-row"));
    if (removeExclusion(state, id)) {
      render();
      restoreFocus(selector, document.querySelector("#mine-never-creator"));
      announce(`${label} can be recommended again in new sets.`);
    }
    return;
  }

  if (button.dataset.action === "mine-back") {
    navigate(canAccess(state.mineReturn) ? state.mineReturn : "favorites");
  }
}

export async function handleMineChange(event, { render, restoreFocus, announce, updateStepper }) {
  const restoreFile = event.target.closest("[data-mine-restore-file]");
  if (restoreFile?.files?.[0]) {
    try {
      const text = await restoreFile.files[0].text();
      if (!window.confirm("Restore this Tastemake backup? This replaces your current Tastemake data.")) {
        restoreFile.value = "";
        announce("Restore cancelled.");
        return;
      }
      restoreStateFromBackupText(text);
      render();
      updateStepper?.();
      restoreFocus("[data-mine-restore]");
      announce("Your Tastemake backup was restored.");
    } catch (error) {
      restoreFile.value = "";
      announce(error?.message || "Tastemake could not restore that backup.");
    }
    return;
  }

  const area = event.target.closest("[data-mine-area]");
  if (area) {
    const id = area.dataset.mineArea;
    state.areas[id] = area.checked;
    if (!AREAS.some((a) => state.areas[a.id] !== false)) state.areas[id] = true;   // never all off
    const enabled = AREAS.filter((a) => state.areas[a.id] !== false).map((a) => a.id);
    state.setupAreas = enabled.length === AREAS.length ? new Set(["all"]) : new Set(enabled);
    const label = AREAS.find((a) => a.id === id).label;
    render();
    restoreFocus(`[data-mine-area="${id}"]`);
    announce(`${label} is ${state.areas[id] ? "on" : "off"} for new sets.`);
    return;
  }
  const never = event.target.closest("[data-mine-never-genre]");
  if (never) {
    const id = never.dataset.mineNeverGenre;
    const label = EXCLUDABLE_GENRES.find((g) => g.id === id)?.label ?? id;
    if (never.checked) addExclusion(state, makeExclusion("genre", id));
    else removeExclusion(state, `genre:${id}`);
    render();
    restoreFocus(`[data-mine-never-genre="${id}"]`);
    announce(never.checked ? `${label} won’t be recommended in new sets.` : `${label} can be recommended again.`);
    return;
  }
  if (event.target.closest("[data-mine-curveball]")) {
    state.curveball = event.target.checked;
    state.recommendationStyle = state.curveball ? "balanced" : "safe";
    render();
    restoreFocus("[data-mine-curveball]");
    announce(`Curveball is ${state.curveball ? "on" : "off"} for new sets.`);
  }
}
