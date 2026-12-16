import {
  and,
  asc,
  desc,
  eq,
  exists,
  gte,
  ilike,
  lte,
  ne,
  sql,
  type SQL,
} from "drizzle-orm";
import { type AnyPgColumn } from "drizzle-orm/pg-core";
import { db } from "../../infrastructure/database/db.js";
import {
  favoriteRentals,
  rentalImages,
  rentals,
  type NewRental,
} from "../../infrastructure/database/schema.js";
import { toApiObject, toApiObjects } from "../../shared/utils/case.js";
import { getLocationNames } from "../locations/locations.repository.js";
import { deleteOwnerImageFiles } from "../images/images.service.js";
import { listEntityAudit, recordAudit } from "../audit/audit.service.js";
import {
  type RentalFilters,
  type RentalPageQuery,
  type RentalPayload,
  type RentalSortKey,
} from "./rentals.schema.js";
import {
  areaInSquareMeters,
  pageOffset,
  sortNullsLast,
  totalRowsColumn,
  type SortOrder,
} from "../../shared/utils/paging.js";
import {
  withRecordCodeLock,
  type Transaction,
} from "../../infrastructure/database/record-codes.js";
import { searchTextContains, searchTokens } from "../../shared/utils/search.js";
import { NO_PRIVACY, type RequestPrivacy } from "../privacy/privacy.hooks.js";
import { visibleSearchText } from "../privacy/privacy.search.js";

const ENTITY = "rental";
// عمود البحث (هجرة 0003، غير معرّف في schema.ts): الحقول النصية والإيجار
// والمساحة بأحرف صغيرة، تفصلها مسافات.
const SEARCH_TEXT = sql`${rentals}."search_text"`;

/** search_text's columns (0003) and the privacy field of each. */
const SEARCH_COLUMNS = [
  [null, "code"],
  ["listings.name", "name"],
  ["listings.property_type", "property_type"],
  ["listings.price", "rent_period"],
  ["listings.area", "area_unit"],
  ["listings.location", "governorate"],
  ["listings.location", "district"],
  ["listings.location", "neighborhood"],
  ["listings.address", "address_details"],
  ["listings.owner_name", "owner_name"],
  ["listings.owner_phone", "owner_phone"],
  ["listings.owner_notes", "owner_notes"],
  ["listings.specs", "other_details"],
  ["listings.notes", "notes"],
  ["listings.price", "rent_price"],
  ["listings.area", "area_value"],
] as const;

function parseAmenities(value?: string) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/** شروط الفلاتر والبحث المشتركة بين القائمة الكاملة والقائمة المقسّمة. */
function rentalConditions(
  filters: Omit<RentalFilters, "limit" | "offset">,
  privacy: RequestPrivacy,
) {
  const where: SQL[] =
    filters.status || filters.include_archived === "true"
      ? []
      : [ne(rentals.status, "archived")];
  if (filters.status) where.push(eq(rentals.status, filters.status));
  if (typeof filters.owner_person_id === "number")
    where.push(eq(rentals.ownerPersonId, filters.owner_person_id));
  if (filters.property_type)
    where.push(eq(rentals.propertyType, filters.property_type));
  if (filters.rent_period)
    where.push(eq(rentals.rentPeriod, filters.rent_period));
  if (typeof filters.rent_price_min === "number")
    where.push(gte(rentals.rentPrice, String(filters.rent_price_min)));
  if (typeof filters.rent_price_max === "number")
    where.push(lte(rentals.rentPrice, String(filters.rent_price_max)));
  if (typeof filters.area_min === "number")
    where.push(gte(rentals.areaValue, String(filters.area_min)));
  if (typeof filters.area_max === "number")
    where.push(lte(rentals.areaValue, String(filters.area_max)));
  if (typeof filters.rooms_count === "number")
    where.push(gte(rentals.roomsCount, filters.rooms_count));
  if (typeof filters.bathrooms_count === "number")
    where.push(gte(rentals.bathroomsCount, filters.bathrooms_count));
  if (typeof filters.floors_count === "number")
    where.push(gte(rentals.floorsCount, filters.floors_count));
  if (typeof filters.governorate_id === "number")
    where.push(eq(rentals.governorateId, filters.governorate_id));
  if (typeof filters.district_id === "number")
    where.push(eq(rentals.districtId, filters.district_id));
  if (typeof filters.neighborhood_id === "number")
    where.push(eq(rentals.neighborhoodId, filters.neighborhood_id));
  if (filters.negotiable)
    where.push(eq(rentals.isNegotiable, filters.negotiable === "true"));
  const amenities = parseAmenities(filters.amenities);
  if (amenities)
    where.push(
      sql`${rentals.amenities} @> ${JSON.stringify(amenities)}::jsonb`,
    );
  const searchText = visibleSearchText(
    privacy,
    SEARCH_TEXT,
    "rentals",
    SEARCH_COLUMNS,
  );
  for (const token of searchTokens(filters.q))
    where.push(searchTextContains(searchText, token));
  return where;
}

export async function listRentals(
  filters: RentalFilters,
  privacy: RequestPrivacy = NO_PRIVACY,
) {
  const where = rentalConditions(filters, privacy);
  let query = db
    .select()
    .from(rentals)
    .where(and(...where))
    .orderBy(desc(rentals.createdAt), desc(rentals.id))
    .$dynamic();
  if (typeof filters.limit === "number")
    query = query.limit(filters.limit).offset(filters.offset ?? 0);
  return toApiObjects(await query, "rentals");
}

const RENTAL_SORT_COLUMNS: Record<
  Exclude<RentalSortKey, "area">,
  AnyPgColumn
> = {
  created_at: rentals.createdAt,
  updated_at: rentals.updatedAt,
  name: rentals.name,
  code: rentals.code,
  property_type: rentals.propertyType,
  rent_price: rentals.rentPrice,
  district: rentals.district,
  rooms_count: rentals.roomsCount,
  bathrooms_count: rentals.bathroomsCount,
  owner_name: rentals.ownerName,
  status: rentals.status,
};

/** نفس قواعد ترتيب العروض (propertyOrder): فرز ثانوي ثابت بين الصفحات. */
function rentalOrder(sortKey: RentalSortKey, order: SortOrder): SQL[] {
  if (sortKey === "area")
    return [
      sortNullsLast(
        areaInSquareMeters(rentals.areaValue, rentals.areaUnit),
        order,
      ),
      asc(rentals.id),
    ];
  if (sortKey === "created_at")
    return [
      sortNullsLast(rentals.createdAt, order),
      order === "asc" ? asc(rentals.id) : desc(rentals.id),
    ];
  return [
    sortNullsLast(RENTAL_SORT_COLUMNS[sortKey], order),
    desc(rentals.createdAt),
    desc(rentals.id),
  ];
}

export async function listRentalsPage(
  query: RentalPageQuery,
  userId?: number,
  privacy: RequestPrivacy = NO_PRIVACY,
) {
  const where = rentalConditions(query, privacy);
  if (query.favorites_only === "true")
    where.push(
      userId === undefined
        ? sql`false`
        : exists(
            db
              .select({ id: favoriteRentals.rentalId })
              .from(favoriteRentals)
              .where(
                and(
                  eq(favoriteRentals.userId, userId),
                  eq(favoriteRentals.rentalId, rentals.id),
                ),
              ),
          ),
    );
  const condition = and(...where);
  const rows = await db
    .select({ rental: rentals, total: totalRowsColumn() })
    .from(rentals)
    .where(condition)
    .orderBy(...rentalOrder(query.sort_by, query.sort_order))
    .limit(query.page_size)
    .offset(pageOffset(query.page, query.page_size));
  // صفحة بعد النهاية لا صفوف فيها تحمل العدد، فيُعدّ منفصلاً.
  const total =
    rows[0]?.total ??
    (query.page > 1 ? await db.$count(rentals, condition) : 0);
  return {
    items: toApiObjects(
      rows.map((row) => row.rental),
      "rentals",
    ),
    total,
    page: query.page,
    page_size: query.page_size,
  };
}

export async function getRental(id: number) {
  const [rental] = await db
    .select()
    .from(rentals)
    .where(eq(rentals.id, id))
    .limit(1);
  return rental ? toApiObject(rental, "rentals") : null;
}

async function normalizePayload(
  payload: RentalPayload,
): Promise<Omit<NewRental, "code">> {
  const names = await getLocationNames(payload);
  const governorate = payload.governorate_id
    ? names.governorate
    : (payload.governorate ?? null);
  const district = payload.district_id
    ? names.district
    : (payload.district ?? null);
  const neighborhood = payload.neighborhood_id
    ? names.neighborhood
    : (payload.neighborhood ?? null);
  return {
    name: payload.name ?? null,
    propertyType: payload.property_type,
    rentPrice: String(payload.rent_price),
    rentPeriod: payload.rent_period,
    areaValue: String(payload.area_value),
    areaUnit: payload.area_unit,
    floorsCount: payload.floors_count ?? null,
    roomsCount: payload.rooms_count ?? null,
    bathroomsCount: payload.bathrooms_count ?? null,
    amenities: payload.amenities,
    otherDetails: payload.other_details,
    governorateId: payload.governorate_id ?? null,
    districtId: payload.district_id ?? null,
    neighborhoodId: payload.neighborhood_id ?? null,
    governorate,
    district,
    neighborhood,
    addressDetails: payload.address_details,
    latitude: payload.latitude,
    longitude: payload.longitude,
    locationLink: payload.location_link,
    ownerPersonId: payload.owner_person_id ?? null,
    ownerName: payload.owner_name,
    ownerPhone: payload.owner_phone,
    ownerNotes: payload.owner_notes,
    status: payload.status,
    isNegotiable: payload.is_negotiable,
    notes: payload.notes,
  };
}

async function generateRentalCode(tx: Transaction) {
  const [last] = await tx
    .select({ code: rentals.code })
    .from(rentals)
    .where(ilike(rentals.code, "R-%"))
    .orderBy(desc(rentals.id))
    .limit(1);
  const next = last?.code ? Number(last.code.split("-")[1] ?? 0) + 1 : 1;
  return `R-${String(next).padStart(4, "0")}`;
}

export async function createRental(payload: RentalPayload, userId?: number) {
  const values = await normalizePayload(payload);
  const [row] = await withRecordCodeLock("rentals", async (tx) =>
    tx
      .insert(rentals)
      .values({ ...values, code: await generateRentalCode(tx) })
      .returning(),
  );
  const result = toApiObject(row, "rentals");
  await recordAudit({
    entityType: ENTITY,
    entityId: row.id,
    action: "created",
    newValue: result,
    userId,
  });
  return result;
}

export async function updateRental(
  id: number,
  payload: RentalPayload,
  userId?: number,
) {
  const before = await getRental(id);
  if (!before) return null;
  const [row] = await db
    .update(rentals)
    .set({ ...(await normalizePayload(payload)), updatedAt: new Date() })
    .where(eq(rentals.id, id))
    .returning();
  if (!row) return null;
  const result = toApiObject(row, "rentals");
  await recordAudit({
    entityType: ENTITY,
    entityId: id,
    action: "updated",
    oldValue: before,
    newValue: result,
    userId,
  });
  return result;
}

/** يحذف الإيجار ثم ملفات صوره بعد نجاح الحذف، كما في العقارات. */
export async function deleteRental(id: number, userId?: number) {
  const deleted = await db.transaction(async (tx) => {
    // يقفل الصف أولاً فينتظر أي رفع صور جارٍ، ولا تفوت القائمة صورة أُضيفت.
    const [locked] = await tx
      .select({ id: rentals.id })
      .from(rentals)
      .where(eq(rentals.id, id))
      .for("update");
    if (!locked) return null;
    const images = await tx
      .select({ filePath: rentalImages.filePath })
      .from(rentalImages)
      .where(eq(rentalImages.rentalId, id));
    const [row] = await tx
      .delete(rentals)
      .where(eq(rentals.id, id))
      .returning();
    return row ? { row, images } : null;
  });
  if (!deleted) return null;
  const row = deleted.row;
  deleteOwnerImageFiles(
    "rentals",
    id,
    deleted.images.map((image) => image.filePath),
  );
  const result = toApiObject(row, "rentals");
  await recordAudit({
    entityType: ENTITY,
    entityId: id,
    action: "deleted",
    oldValue: result,
    userId,
  });
  return result;
}

export async function archiveRental(id: number, userId?: number) {
  const now = new Date();
  const [row] = await db
    .update(rentals)
    .set({ status: "archived", archivedAt: now, updatedAt: now })
    .where(eq(rentals.id, id))
    .returning();
  if (!row) return null;
  const result = toApiObject(row, "rentals");
  await recordAudit({
    entityType: ENTITY,
    entityId: id,
    action: "archived",
    userId,
  });
  return result;
}

export async function restoreRental(id: number, userId?: number) {
  const [row] = await db
    .update(rentals)
    .set({ status: "available", archivedAt: null, updatedAt: new Date() })
    .where(eq(rentals.id, id))
    .returning();
  if (!row) return null;
  const result = toApiObject(row, "rentals");
  await recordAudit({
    entityType: ENTITY,
    entityId: id,
    action: "restored",
    userId,
  });
  return result;
}

export function getRentalAudit(id: number) {
  return listEntityAudit(ENTITY, id);
}
