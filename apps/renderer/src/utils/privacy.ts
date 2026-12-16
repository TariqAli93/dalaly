import type { Masked } from "../types";

/**
 * The value the API sends in place of a field the office's privacy settings
 * hide. The renderer never sees the real value while it is hidden, so it
 * only has to show the mask as it is, never compute with it, and never let a
 * masked value pass as empty or zero.
 */
export const MASK: Masked = "******";

export function isMasked(value: unknown): value is Masked {
  return value === MASK;
}

/** Whether any of these values is hidden. */
export function anyMasked(...values: unknown[]) {
  return values.some(isMasked);
}
