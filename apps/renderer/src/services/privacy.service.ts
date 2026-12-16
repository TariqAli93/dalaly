import type {
  PrivacyExportKind,
  PrivacySettings,
  PrivacyStatus,
  PrivacyUnlockResult,
} from "../types";
import { request } from "./api.service";

export function fetchPrivacyStatus() {
  return request<PrivacyStatus>("/privacy/status");
}

/** Shows protected values to this session for a while (Super Admin, PIN again). */
export function unlockPrivacy(pin: string) {
  return request<PrivacyUnlockResult>("/privacy/unlock", {
    method: "POST",
    body: JSON.stringify({ pin }),
  });
}

export function lockPrivacy() {
  return request<{ unlocked: boolean }>("/privacy/lock", { method: "POST" });
}

export function fetchPrivacySettings() {
  return request<PrivacySettings>("/privacy/settings");
}

export function savePrivacySettings(payload: {
  pin: string;
  fields: Record<string, boolean>;
  unlock_minutes: number;
}) {
  return request<{ ok: boolean }>("/privacy/settings", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function resetPrivacySettings(pin: string) {
  return request<{ ok: boolean }>("/privacy/settings/reset", {
    method: "POST",
    body: JSON.stringify({ pin }),
  });
}

/** Tells the API an export or print was made; it records one made while unlocked. */
export function reportExport(kind: PrivacyExportKind, target?: string) {
  return request<null>("/privacy/exports", {
    method: "POST",
    body: JSON.stringify({ kind, ...(target ? { target } : {}) }),
  });
}
