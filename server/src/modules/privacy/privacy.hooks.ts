import { type FastifyInstance, type FastifyRequest } from "fastify";
import { pool } from "../../infrastructure/database/pool.js";
import {
  containsMask,
  isPlanEmpty,
  maskPayload,
  maskPlanFor,
  restoreMasked,
} from "./privacy.mask.js";
import { PRIVACY_FIELDS, UNMASKED_ROUTES } from "./privacy.registry.js";
import { activeGrant, hiddenFieldIds } from "./privacy.service.js";

/** What this request may see. Repositories read it to keep searches off hidden fields. */
export type RequestPrivacy = {
  /** Field ids hidden from this request; empty while the user has unlocked. */
  hidden: ReadonlySet<string>;
  unlocked: boolean;
  isHidden(fieldId: string): boolean;
};

declare module "fastify" {
  interface FastifyRequest {
    privacy?: RequestPrivacy;
  }
}

/** For calls made outside a request (scheduled work, tests): nothing hidden. */
export const NO_PRIVACY: RequestPrivacy = {
  hidden: new Set(),
  unlocked: true,
  isHidden: () => false,
};

/**
 * Records a form may save back with a masked value, and the table each is
 * read from to put the stored value in its place. Every one of these updates
 * replaces the whole record, so a mask left in the body must become the
 * stored value rather than be left out. A mask is only ever replaced by the
 * same record's value at the same path, so nothing hidden can be copied
 * elsewhere. Any other request has its masks left out, as if the field had
 * not been sent.
 */
const EDIT_TARGETS: Array<{ route: RegExp; table: string }> = [
  { route: /^\/api\/people\/(\d+)$/, table: "people" },
  { route: /^\/api\/properties\/(\d+)$/, table: "properties" },
  { route: /^\/api\/rentals\/(\d+)$/, table: "rentals" },
  { route: /^\/api\/purchase-requests\/(\d+)$/, table: "purchase_requests" },
  { route: /^\/api\/rental-requests\/(\d+)$/, table: "rental_requests" },
  { route: /^\/api\/deals\/(\d+)$/, table: "deals" },
  { route: /^\/api\/activities\/(\d+)$/, table: "activities" },
  {
    route: /^\/api\/properties\/\d+\/followups\/(\d+)$/,
    table: "property_followups",
  },
  {
    route: /^\/api\/rentals\/\d+\/followups\/(\d+)$/,
    table: "rental_followups",
  },
  { route: /^\/api\/documents\/(\d+)$/, table: "identity_documents" },
  { route: /^\/api\/agreements\/(\d+)$/, table: "agreements" },
  // A renewal starts from the lease's terms, which the dialog pre-fills.
  { route: /^\/api\/leases\/(\d+)\/renew$/, table: "leases" },
];

const pathOf = (request: FastifyRequest) => request.url.split("?")[0]!;

const ALL_FIELDS: ReadonlySet<string> = new Set(
  PRIVACY_FIELDS.map((field) => field.id),
);

async function storedRow(table: string, id: string) {
  // The table name comes from EDIT_TARGETS above, never from the request.
  const { rows } = await pool.query<{ row: Record<string, unknown> }>(
    `SELECT to_jsonb(t) AS row FROM "${table}" t WHERE id = $1`,
    [id],
  );
  return rows[0]?.row ?? null;
}

/** Drops `sort_by` values and filter parameters that read a hidden field. */
function stripHiddenQuery(
  request: FastifyRequest,
  hidden: ReadonlySet<string>,
) {
  const query = request.query as Record<string, unknown> | undefined;
  if (!query || typeof query !== "object") return;
  const path = pathOf(request);
  for (const field of PRIVACY_FIELDS) {
    if (!hidden.has(field.id)) continue;
    for (const sort of field.sorts ?? []) {
      if (
        sort.routes.some((route) => route.test(path)) &&
        sort.values.includes(String(query.sort_by))
      )
        delete query.sort_by;
    }
    for (const filter of field.filters ?? []) {
      if (!filter.routes.some((route) => route.test(path))) continue;
      for (const param of filter.params) delete query[param];
    }
  }
}

export function registerPrivacyHooks(app: FastifyInstance) {
  app.addHook("preHandler", async (request) => {
    // Anonymous routes (health, setup, sign-in) return no business data and
    // run before the database is ready, so they do not read the policy.
    if (!request.user) {
      request.privacy = {
        hidden: ALL_FIELDS,
        unlocked: false,
        isHidden: () => true,
      };
      return;
    }
    const grant = activeGrant(request.user);
    const hidden = grant ? new Set<string>() : await hiddenFieldIds();
    request.privacy = {
      hidden,
      unlocked: Boolean(grant),
      isHidden: (fieldId) => hidden.has(fieldId),
    };

    if (hidden.size) stripHiddenQuery(request, hidden);

    if (
      (request.method === "POST" ||
        request.method === "PUT" ||
        request.method === "PATCH") &&
      containsMask(request.body)
    ) {
      const path = pathOf(request);
      const target = EDIT_TARGETS.find((item) => item.route.test(path));
      const id = target ? target.route.exec(path)![1]! : null;
      const stored = target && id ? await storedRow(target.table, id) : null;
      request.body = restoreMasked(request.body, stored);
    }
  });

  // Runs for every object or array a route returns. Error bodies carry
  // messages, not records, and files (PDF, images, Word) are not objects.
  app.addHook("preSerialization", async (request, reply, payload) => {
    if (reply.statusCode >= 400 || !payload || typeof payload !== "object")
      return payload;
    const path = pathOf(request);
    if (UNMASKED_ROUTES.some((route) => route.test(path))) return payload;
    const hidden = request.privacy?.hidden ?? (await hiddenFieldIds());
    const plan = maskPlanFor(path, hidden);
    return isPlanEmpty(plan) ? payload : maskPayload(payload, plan);
  });
}
