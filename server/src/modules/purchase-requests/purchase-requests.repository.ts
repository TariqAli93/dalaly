import { and, asc, desc, eq, ilike, ne, or, type SQL } from "drizzle-orm";
import { type AnyPgColumn } from "drizzle-orm/pg-core";
import { db } from "../../infrastructure/database/db.js";
import {
  people,
  purchaseRequests,
  type NewPurchaseRequest,
} from "../../infrastructure/database/schema.js";
import { getLocationNames } from "../locations/locations.repository.js";
import { toApiObject } from "../../shared/utils/case.js";
import {
  pageOffset,
  sortNullsLast,
  totalRowsColumn,
  type SortOrder,
} from "../../shared/utils/paging.js";
import { containsPattern } from "../../shared/utils/search.js";
import { NO_PRIVACY, type RequestPrivacy } from "../privacy/privacy.hooks.js";
import { visibleMatches } from "../privacy/privacy.search.js";
import type {
  PurchaseRequestFilters,
  PurchaseRequestPageQuery,
  PurchaseRequestPayload,
  PurchaseRequestSortKey,
} from "./purchase-requests.schema.js";
import {
  withRecordCodeLock,
  type Transaction,
} from "../../infrastructure/database/record-codes.js";

function apiRow(
  request: Record<string, unknown>,
  customerName: string | null,
  customerCode: string | null,
) {
  return {
    ...toApiObject(request),
    person_name: customerName,
    person_code: customerCode,
  };
}
async function normalize(
  payload: PurchaseRequestPayload,
): Promise<Omit<NewPurchaseRequest, "code">> {
  const names = await getLocationNames(payload);
  return {
    personId: payload.person_id,
    propertyType: payload.property_type,
    budgetMin: payload.budget_min == null ? null : String(payload.budget_min),
    budgetMax: payload.budget_max == null ? null : String(payload.budget_max),
    areaUnit: payload.area_unit,
    areaMin: payload.area_min == null ? null : String(payload.area_min),
    areaMax: payload.area_max == null ? null : String(payload.area_max),
    roomsCount: payload.rooms_count ?? null,
    bathroomsCount: payload.bathrooms_count ?? null,
    floorsCount: payload.floors_count ?? null,
    governorateId: payload.governorate_id ?? null,
    districtId: payload.district_id ?? null,
    neighborhoodId: payload.neighborhood_id ?? null,
    governorate: payload.governorate_id
      ? names.governorate
      : payload.governorate,
    district: payload.district_id ? names.district : payload.district,
    neighborhood: payload.neighborhood_id
      ? names.neighborhood
      : payload.neighborhood,
    amenities: payload.amenities,
    otherRequirements: payload.other_requirements,
    status: payload.status,
    notes: payload.notes,
    updatedAt: new Date(),
  };
}
async function generateCode(tx: Transaction) {
  const [last] = await tx
    .select({ code: purchaseRequests.code })
    .from(purchaseRequests)
    .orderBy(desc(purchaseRequests.id))
    .limit(1);
  return `PR-${String((last?.code ? Number(last.code.split("-")[1] ?? 0) : 0) + 1).padStart(4, "0")}`;
}
/** شروط الفلاتر والبحث المشتركة بين القائمة الكاملة والقائمة المقسّمة. */
function purchaseRequestConditions(
  filters: PurchaseRequestFilters,
  privacy: RequestPrivacy,
) {
  const where: SQL[] = [];
  if (filters.person_id)
    where.push(eq(purchaseRequests.personId, filters.person_id));
  if (filters.property_type)
    where.push(eq(purchaseRequests.propertyType, filters.property_type));
  if (filters.status) where.push(eq(purchaseRequests.status, filters.status));
  else where.push(ne(purchaseRequests.status, "archived"));
  if (filters.governorate_id)
    where.push(eq(purchaseRequests.governorateId, filters.governorate_id));
  if (filters.district_id)
    where.push(eq(purchaseRequests.districtId, filters.district_id));
  if (filters.q) {
    const pattern = containsPattern(filters.q);
    where.push(
      or(
        ...visibleMatches(privacy, [
          [null, ilike(purchaseRequests.code, pattern)],
          [
            "requests.notes",
            ilike(purchaseRequests.otherRequirements, pattern),
          ],
          ["requests.notes", ilike(purchaseRequests.notes, pattern)],
        ]),
      )!,
    );
  }
  return and(...where);
}

export async function listPurchaseRequests(
  filters: PurchaseRequestFilters,
  privacy: RequestPrivacy = NO_PRIVACY,
) {
  const rows = await db
    .select({
      request: purchaseRequests,
      personName: people.fullName,
      personCode: people.code,
    })
    .from(purchaseRequests)
    .innerJoin(people, eq(purchaseRequests.personId, people.id))
    .where(purchaseRequestConditions(filters, privacy))
    .orderBy(desc(purchaseRequests.updatedAt), desc(purchaseRequests.id));
  return rows.map((row) => apiRow(row.request, row.personName, row.personCode));
}

const PURCHASE_REQUEST_SORT_COLUMNS: Record<
  PurchaseRequestSortKey,
  AnyPgColumn
> = {
  updated_at: purchaseRequests.updatedAt,
  created_at: purchaseRequests.createdAt,
  code: purchaseRequests.code,
  person_name: people.fullName,
  property_type: purchaseRequests.propertyType,
  budget_max: purchaseRequests.budgetMax,
  district: purchaseRequests.district,
  status: purchaseRequests.status,
};

/** نفس قواعد ترتيب طلبات الإيجار (rentalRequestOrder). */
function purchaseRequestOrder(
  sortKey: PurchaseRequestSortKey,
  order: SortOrder,
): SQL[] {
  if (sortKey === "updated_at" || sortKey === "created_at")
    return [
      sortNullsLast(PURCHASE_REQUEST_SORT_COLUMNS[sortKey], order),
      order === "asc" ? asc(purchaseRequests.id) : desc(purchaseRequests.id),
    ];
  return [
    sortNullsLast(PURCHASE_REQUEST_SORT_COLUMNS[sortKey], order),
    desc(purchaseRequests.updatedAt),
    desc(purchaseRequests.id),
  ];
}

export async function listPurchaseRequestsPage(
  query: PurchaseRequestPageQuery,
  privacy: RequestPrivacy = NO_PRIVACY,
) {
  const condition = purchaseRequestConditions(query, privacy);
  const rows = await db
    .select({
      request: purchaseRequests,
      personName: people.fullName,
      personCode: people.code,
      total: totalRowsColumn(),
    })
    .from(purchaseRequests)
    .innerJoin(people, eq(purchaseRequests.personId, people.id))
    .where(condition)
    .orderBy(...purchaseRequestOrder(query.sort_by, query.sort_order))
    .limit(query.page_size)
    .offset(pageOffset(query.page, query.page_size));
  // صفحة بعد النهاية لا صفوف فيها تحمل العدد، فيُعدّ منفصلاً.
  const total =
    rows[0]?.total ??
    (query.page > 1 ? await db.$count(purchaseRequests, condition) : 0);
  return {
    items: rows.map((row) =>
      apiRow(row.request, row.personName, row.personCode),
    ),
    total,
    page: query.page,
    page_size: query.page_size,
  };
}
export async function getPurchaseRequest(id: number) {
  const [row] = await db
    .select({
      request: purchaseRequests,
      personName: people.fullName,
      personCode: people.code,
    })
    .from(purchaseRequests)
    .innerJoin(people, eq(purchaseRequests.personId, people.id))
    .where(eq(purchaseRequests.id, id))
    .limit(1);
  return row ? apiRow(row.request, row.personName, row.personCode) : null;
}
export async function createPurchaseRequest(payload: PurchaseRequestPayload) {
  const values = await normalize(payload);
  const [row] = await withRecordCodeLock("purchase_requests", async (tx) =>
    tx
      .insert(purchaseRequests)
      .values({ ...values, code: await generateCode(tx) })
      .returning(),
  );
  return getPurchaseRequest(row.id);
}
export async function updatePurchaseRequest(
  id: number,
  payload: PurchaseRequestPayload,
) {
  const [row] = await db
    .update(purchaseRequests)
    .set(await normalize(payload))
    .where(eq(purchaseRequests.id, id))
    .returning();
  return row ? getPurchaseRequest(row.id) : null;
}
