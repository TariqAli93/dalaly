import { sql, type SQL } from "drizzle-orm";
import type { RequestPrivacy } from "./privacy.hooks.js";

/**
 * Searches that never match on a field the request cannot see: otherwise
 * typing a phone number and getting one row back would confirm whose number
 * it is, even with every value in that row masked.
 */

/** A searched column and the field that hides it (null: never hidden, e.g. a code). */
export type SearchPart = readonly [fieldId: string | null, condition: SQL];

/** The conditions on columns this request may see. */
export function visibleMatches(
  privacy: RequestPrivacy,
  parts: readonly SearchPart[],
): SQL[] {
  return parts
    .filter(([fieldId]) => fieldId === null || !privacy.isHidden(fieldId))
    .map(([, condition]) => condition);
}

/**
 * The text a search token is matched against: the stored `search_text`
 * column (migration 0003, trigram-indexed) while every field in it shows,
 * else the same lower-cased, space-separated text built from the visible
 * columns only, which the table scans for.
 */
export function visibleSearchText(
  privacy: RequestPrivacy,
  stored: SQL,
  table: string,
  columns: ReadonlyArray<readonly [fieldId: string | null, column: string]>,
): SQL {
  if (!columns.some(([fieldId]) => fieldId && privacy.isHidden(fieldId)))
    return stored;
  const visible = columns
    .filter(([fieldId]) => fieldId === null || !privacy.isHidden(fieldId))
    .map(([, column]) => sql.raw(`coalesce("${table}"."${column}"::text, '')`));
  return sql`lower(concat_ws(' ', ${sql.join(visible, sql`, `)}))`;
}
