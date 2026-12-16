import {
  MASK,
  PRIVACY_FIELDS,
  UNMASKED_ROUTES,
  UNMASKED_SUBTREES,
  type PrivacyField,
  type PrivacyRule,
} from "./privacy.registry.js";

/**
 * What one request may not see: the hidden fields' rules that apply to its
 * path, indexed by key. Pure, so the masking is tested without a database.
 */
export type MaskPlan = {
  keys: Map<string, PrivacyRule[]>;
  money: PrivacyRule[];
};

const EMPTY_PLAN: MaskPlan = { keys: new Map(), money: [] };

const MONEY = /^-?\d+\.\d{2}$/;

const applies = (rule: PrivacyRule, path: string) =>
  !rule.routes || rule.routes.some((route) => route.test(path));

export function maskPlanFor(
  path: string,
  hidden: ReadonlySet<string>,
  fields: readonly PrivacyField[] = PRIVACY_FIELDS,
): MaskPlan {
  if (!hidden.size || UNMASKED_ROUTES.some((route) => route.test(path)))
    return EMPTY_PLAN;
  const plan: MaskPlan = { keys: new Map(), money: [] };
  for (const field of fields) {
    if (!hidden.has(field.id)) continue;
    for (const rule of field.rules) {
      if (!applies(rule, path)) continue;
      if (rule.money) plan.money.push(rule);
      for (const key of rule.keys ?? []) {
        const list = plan.keys.get(key) ?? [];
        list.push(rule);
        plan.keys.set(key, list);
      }
    }
  }
  return plan;
}

export const isPlanEmpty = (plan: MaskPlan) =>
  plan.keys.size === 0 && plan.money.length === 0;

/** A hidden value: null and empty stay as they are, anything else is MASK. */
function masked(value: unknown) {
  if (value === null || value === undefined || value === "") return value;
  if (Array.isArray(value) && value.length === 0) return value;
  if (isRecord(value) && Object.keys(value).length === 0) return value;
  return MASK;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const snake = (key: string) =>
  key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

function ruleMatches(
  rule: PrivacyRule,
  ancestors: readonly string[],
  record: Record<string, unknown>,
) {
  if (rule.under && !ancestors.some((key) => rule.under!.includes(key)))
    return false;
  if (rule.notUnder && ancestors.some((key) => rule.notUnder!.includes(key)))
    return false;
  return !rule.when || rule.when(record);
}

/**
 * The payload with every value the plan hides replaced by MASK, in nested
 * records and arrays too. Returns new objects; the input is not changed.
 * Keys are compared in snake_case, so audit rows that kept a record's
 * camelCase keys are covered as well.
 */
export function maskPayload<T>(payload: T, plan: MaskPlan): T {
  if (isPlanEmpty(plan)) return payload;
  return walk(payload, [], false, plan) as T;
}

function walk(
  value: unknown,
  ancestors: readonly string[],
  moneyHidden: boolean,
  plan: MaskPlan,
): unknown {
  if (Array.isArray(value))
    return value.map((item) => walk(item, ancestors, moneyHidden, plan));
  if (!isRecord(value)) {
    return moneyHidden && typeof value === "string" && MONEY.test(value)
      ? MASK
      : value;
  }

  const hideMoney =
    moneyHidden ||
    plan.money.some((rule) => ruleMatches(rule, ancestors, value));
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    const segments = key.split(".").map(snake);
    const leaf = segments[segments.length - 1]!;
    if (UNMASKED_SUBTREES.has(segments[0]!)) {
      result[key] = item;
      continue;
    }
    const path =
      segments.length > 1
        ? [...ancestors, ...segments.slice(0, -1)]
        : ancestors;
    const rules = plan.keys.get(leaf);
    if (rules?.some((rule) => ruleMatches(rule, path, value))) {
      result[key] = masked(item);
      continue;
    }
    result[key] = walk(item, [...path, leaf], hideMoney, plan);
  }
  return result;
}

/** Whether a value is the mask (a hidden value sent back unchanged). */
export const isMasked = (value: unknown) => value === MASK;

/**
 * A request body with each MASK replaced by the stored value at the same
 * path, or left out where nothing is stored there. A form that was shown a
 * hidden value saves it back unchanged instead of overwriting it with MASK;
 * a value the user typed over the mask is kept.
 */
export function restoreMasked(
  body: unknown,
  stored: Record<string, unknown> | null,
): unknown {
  if (Array.isArray(body))
    return body
      .filter((item) => !isMasked(item))
      .map((item) => restoreMasked(item, null));
  if (!isRecord(body)) return body;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(body)) {
    const current = stored?.[key];
    if (isMasked(item)) {
      if (stored && key in stored) result[key] = current;
      continue;
    }
    result[key] = restoreMasked(item, isRecord(current) ? current : null);
  }
  return result;
}

/** Whether a body carries the mask anywhere. */
export function containsMask(body: unknown): boolean {
  if (isMasked(body)) return true;
  if (Array.isArray(body)) return body.some(containsMask);
  if (isRecord(body)) return Object.values(body).some(containsMask);
  return false;
}
