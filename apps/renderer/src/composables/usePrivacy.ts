import { computed, ref } from "vue";
import * as privacyService from "../services/privacy.service";
import type { PrivacyExportKind, PrivacyStatus } from "../types";
import { clearStoredDrafts } from "../utils/localDraft";

/**
 * This session's privacy state: which fields the API hides, and whether a
 * Super Admin has unlocked them for a while. The API decides; this only
 * shows the state, counts down, and wipes what was revealed when access
 * ends.
 *
 * "Wiping" bumps `privacyEpoch`: the layout re-mounts the current page
 * (keyed on it), and every cache registered with `onPrivacyReset` drops its
 * rows, so no value fetched while unlocked stays in memory or on screen.
 */
const status = ref<PrivacyStatus | null>(null);
/** Server time minus local time, so the countdown follows the API's clock. */
let clockOffset = 0;
const now = ref(Date.now());
const privacyEpoch = ref(0);
const resetHandlers = new Set<() => void>();
let ticker: ReturnType<typeof setInterval> | null = null;
let lastCheck = 0;
/** While unlocked, how often the status is asked again (a policy change or role loss ends it). */
const RECHECK_MS = 30_000;

const unlocked = computed(() => Boolean(status.value?.unlocked));
const canManage = computed(() => Boolean(status.value?.can_manage));
const hiddenFields = computed(() => new Set(status.value?.hidden_fields ?? []));
const remainingSeconds = computed(() => {
  const expires = status.value?.expires_at;
  if (!expires) return 0;
  return Math.max(
    0,
    Math.ceil((Date.parse(expires) - (now.value + clockOffset)) / 1000),
  );
});

/** Registers a cache to empty whenever revealed values must go. */
export function onPrivacyReset(handler: () => void) {
  resetHandlers.add(handler);
  return () => resetHandlers.delete(handler);
}

function purge(revealedEnded = false) {
  if (revealedEnded) clearStoredDrafts();
  for (const handler of resetHandlers) handler();
  privacyEpoch.value += 1;
}

function stopTicker() {
  if (ticker) clearInterval(ticker);
  ticker = null;
}

function startTicker() {
  stopTicker();
  ticker = setInterval(() => {
    now.value = Date.now();
    if (!unlocked.value) return stopTicker();
    if (remainingSeconds.value <= 0 || now.value - lastCheck >= RECHECK_MS)
      void refresh();
  }, 1000);
}

function apply(next: PrivacyStatus) {
  const wasUnlocked = unlocked.value;
  const before = status.value?.hidden_fields.join(",");
  clockOffset = Date.parse(next.server_time) - Date.now();
  now.value = Date.now();
  lastCheck = now.value;
  status.value = next;
  if (next.unlocked) startTicker();
  else stopTicker();
  // Revealed values (or a policy that hid more) must leave the screen.
  const ended = wasUnlocked && !next.unlocked;
  if (
    ended ||
    (before !== undefined && before !== next.hidden_fields.join(","))
  )
    purge(ended);
}

async function refresh() {
  try {
    apply(await privacyService.fetchPrivacyStatus());
  } catch {
    // Signed out or offline: the API masks regardless; keep the last state.
  }
}

async function unlock(pin: string) {
  await privacyService.unlockPrivacy(pin);
  // The hidden list empties, so apply() reloads what is on screen.
  await refresh();
}

async function lock() {
  try {
    await privacyService.lockPrivacy();
  } finally {
    // refresh() sees the unlock end and purges. If the API cannot be asked,
    // the values still go from the screen.
    await refresh();
    if (unlocked.value && status.value) {
      status.value = { ...status.value, unlocked: false, expires_at: null };
      stopTicker();
      purge(true);
    }
  }
}

/** On sign-out: forget everything; the next session starts locked. */
function clear() {
  stopTicker();
  const wasUnlocked = unlocked.value;
  status.value = null;
  if (wasUnlocked) purge(true);
}

/** Records an export or print the user made; the API keeps only unlocked ones. */
function reportExport(kind: PrivacyExportKind, target?: string) {
  if (!unlocked.value) return;
  void privacyService.reportExport(kind, target).catch(() => undefined);
}

export function usePrivacy() {
  return {
    status,
    unlocked,
    canManage,
    hiddenFields,
    remainingSeconds,
    privacyEpoch,
    isHidden: (fieldId: string) => hiddenFields.value.has(fieldId),
    refresh,
    unlock,
    lock,
    clear,
    reportExport,
  };
}
