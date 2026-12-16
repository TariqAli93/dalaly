/**
 * What the API sends in place of a value the office's privacy settings hide
 * (`MASK` in server/src/modules/privacy/privacy.registry.ts). A string field
 * may hold it as is; a number field that can be hidden says so in its type.
 */
export type Masked = "******";

/** GET /privacy/status: this session's view. */
export type PrivacyStatus = {
  mask: Masked;
  /** Super Admin: may reveal protected values and change the settings. */
  can_manage: boolean;
  unlocked: boolean;
  expires_at: string | null;
  server_time: string;
  unlock_minutes: number;
  /** false when the API could not read the settings and hides every field. */
  policy_available: boolean;
  /** Ids of the fields hidden from this session (empty while unlocked). */
  hidden_fields: string[];
};

export type PrivacyUnlockResult = {
  unlocked: boolean;
  expires_at: string;
  server_time: string;
};

export type PrivacyFieldSetting = {
  id: string;
  label: string;
  description: string | null;
  protected: boolean;
  default_protected: boolean;
};

/** GET /privacy/settings (Super Admin). */
export type PrivacySettings = {
  unlock_minutes: number;
  default_unlock_minutes: number;
  min_unlock_minutes: number;
  max_unlock_minutes: number;
  modules: Array<{ id: string; label: string; fields: PrivacyFieldSetting[] }>;
};

export type PrivacyExportKind =
  "pdf" | "print" | "excel" | "docx" | "clipboard" | "file";
