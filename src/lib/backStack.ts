import { useLayoutEffect, useRef } from 'react';

/**
 * The phone's Back (Android back button, iOS back swipe, the browser's Back) for sheets and modals.
 *
 * Every open sheet registers a layer with what its top-left ‹ does (step back, undo, back to the
 * sheet it came from, or close). While any layer is open, one history entry (the sentinel) sits on
 * top of the history; Back pops it, the top layer's handler runs, and the sentinel is pushed again if
 * anything is still open. So Back always does what the ‹ on screen does, and a sheet adds at most one
 * history entry however many steps it has.
 *
 * Pages that are history entries themselves (`useHistoryPage`) share this module's queue, so a
 * programmatic `history.go` and the next push never race (a push while a pop is in flight would be
 * popped instead).
 */

/** On every entry at or above the sentinel (pages pushed over it inherit it) */
const MARK = 'jellySheets';
/** Only on the sentinel itself: its id (pages pushed over it drop it) */
export const SENTINEL_KEY = 'jellySheetTop';

interface Layer {
  onBack: () => void;
  /** True when this Back keeps the sheet open (it undoes a step), checked just before it runs */
  stays: () => boolean;
}

const layers: Layer[] = [];
let sentinelId = 0;
/** The id of our sentinel in the history, or 0 when there is none we still use */
let armedId = 0;
/** Sentinels left under a page when everything closed; skipped when Back lands on one */
const deadIds = new Set<number>();
let pendingPops = 0;
let popTimer: ReturnType<typeof setTimeout> | null = null;
const queued: Array<() => void> = [];

function state(): Record<string, unknown> {
  return (window.history.state as Record<string, unknown> | null) ?? {};
}

function flushQueue() {
  while (pendingPops === 0 && queued.length > 0) queued.shift()!();
}

/** Goes `n` entries back, and holds `afterHistorySettles` work until the browser has done it */
export function historyBack(n = 1) {
  if (n <= 0) return;
  pendingPops++;
  // If the pop never comes (nothing to go back to), don't hold pushes forever
  if (popTimer) clearTimeout(popTimer);
  popTimer = setTimeout(() => {
    pendingPops = 0;
    flushQueue();
  }, 600);
  window.history.go(-n);
}

/** Runs `fn` now, or once a `historyBack` in flight has landed */
export function afterHistorySettles(fn: () => void) {
  if (pendingPops === 0) fn();
  else queued.push(fn);
}

/** True while a `historyBack` is in flight (its popstate is not the user's Back) */
export function historyBackPending(): boolean {
  return pendingPops > 0;
}

/** A page pushing its own entry: drops the sentinel's id so the page isn't mistaken for it */
export function pageState(key: string): Record<string, unknown> {
  const next: Record<string, unknown> = { ...state(), [key]: true };
  delete next[SENTINEL_KEY];
  return next;
}

let syncScheduled = false;
function scheduleSync() {
  if (syncScheduled) return;
  syncScheduled = true;
  // After React has applied what the last handler changed (layers mount and unmount in layout effects)
  setTimeout(() => {
    syncScheduled = false;
    afterHistorySettles(sync);
  }, 0);
}

function sync() {
  const s = state();
  const onTop = typeof s[SENTINEL_KEY] === 'number' ? (s[SENTINEL_KEY] as number) : 0;
  if (layers.length > 0) {
    if (onTop && (onTop === armedId || deadIds.has(onTop))) {
      // Ours (or a leftover one we can use again)
      deadIds.delete(onTop);
      armedId = onTop;
      return;
    }
    if (armedId && s[MARK] === armedId) return; // Under a page that was pushed over it
    sentinelId++;
    armedId = sentinelId;
    window.history.pushState({ ...s, [MARK]: armedId, [SENTINEL_KEY]: armedId }, '');
    return;
  }
  // Nothing open
  if (!armedId) {
    if (onTop && deadIds.has(onTop)) {
      deadIds.delete(onTop);
      historyBack(1);
    }
    return;
  }
  if (onTop === armedId) historyBack(1);
  else deadIds.add(armedId); // A page sits over it: skip it when Back gets there
  armedId = 0;
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (pendingPops > 0) {
      pendingPops--;
      if (pendingPops === 0 && popTimer) {
        clearTimeout(popTimer);
        popTimer = null;
      }
      flushQueue();
      scheduleSync();
      return;
    }
    const s = state();
    if (armedId && s[MARK] !== armedId) {
      // Back went past our sentinel: the top sheet steps back. When that only undoes a step, re-arm
      // right away (before React settles) so a quick second Back steps again instead of leaving the
      // page; when it closes the sheet, the next sync sorts out the history.
      armedId = 0;
      const top = layers[layers.length - 1];
      const stays = top?.stays() ?? false;
      top?.onBack();
      if (stays) {
        sentinelId++;
        armedId = sentinelId;
        window.history.pushState({ ...s, [MARK]: armedId, [SENTINEL_KEY]: armedId }, '');
      }
    }
    scheduleSync();
  });
}

/**
 * While `active`, the phone's Back runs `onBack` (when this is the top layer). Layers stack in the
 * order they open, so a sheet opened over another one gets Back first.
 */
export function useBackHandler(active: boolean, onBack: () => void, stays: () => boolean = () => false) {
  const ref = useRef(onBack);
  ref.current = onBack;
  const staysRef = useRef(stays);
  staysRef.current = stays;
  useLayoutEffect(() => {
    if (!active) return;
    const layer: Layer = { onBack: () => ref.current(), stays: () => staysRef.current() };
    layers.push(layer);
    scheduleSync();
    return () => {
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
      scheduleSync();
    };
  }, [active]);
}

/** Tests only */
export function _resetBackStack() {
  layers.length = 0;
  armedId = 0;
  deadIds.clear();
  pendingPops = 0;
  queued.length = 0;
}
