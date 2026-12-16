/**
 * Every business-data field the office can hide, grouped by module. A field's
 * `id` is stable (stored in the policy and in audit rows); its label is only
 * what the settings screen shows.
 *
 * A field is found in a response by its keys (`rules`), not by the table it
 * came from, so the same value is hidden wherever it travels: a customer's
 * name in a deal, a lease, a voucher or a contract's parties. Keys are
 * snake_case; a dotted key (a contract's `seller.full_name`) is read as its
 * path. A new business column needs its keys here, and a test in
 * `scripts/privacy-registry.test.ts` fails when a renderer type declares a
 * key no field or exemption covers.
 *
 * Technical ids, codes, dates, staff names and secrets are not registered.
 */

export const MASK = "******";

export const PRIVACY_MODULES = [
  { id: "people", label: "العملاء" },
  { id: "listings", label: "عروض البيع والإيجار" },
  { id: "requests", label: "طلبات العملاء" },
  { id: "deals", label: "الصفقات" },
  { id: "commissions", label: "العمولات" },
  { id: "agreements", label: "العقود" },
  { id: "leases", label: "الإيجارات السارية" },
  { id: "accounting", label: "الحسابات" },
  { id: "tasks", label: "المهام والمتابعات" },
  { id: "documents", label: "المستندات" },
] as const;

export type PrivacyModuleId = (typeof PRIVACY_MODULES)[number]["id"];

export type PrivacyRule = {
  /** Keys (the last segment of a dotted key) that carry the value. */
  keys?: readonly string[];
  /** Request paths where the rule applies; every path when absent. */
  routes?: readonly RegExp[];
  /** Only inside a value whose path has one of these keys above it. */
  under?: readonly string[];
  /** Never inside a value whose path has one of these keys above it. */
  notUnder?: readonly string[];
  /** Every decimal amount ("123.45") in the matching routes, whatever its key. */
  money?: true;
  /** Only in objects (and, for money, their contents) this accepts. */
  when?: (record: Record<string, unknown>) => boolean;
};

export type PrivacyField = {
  id: string;
  module: PrivacyModuleId;
  label: string;
  description?: string;
  defaultProtected: boolean;
  rules: readonly PrivacyRule[];
  /** `sort_by` values that order by this field, dropped while it is hidden. */
  sorts?: ReadonlyArray<{
    routes: readonly RegExp[];
    values: readonly string[];
  }>;
  /** Query parameters that filter by this field, dropped while it is hidden. */
  filters?: ReadonlyArray<{
    routes: readonly RegExp[];
    params: readonly string[];
  }>;
};

// ─── Route patterns ──────────────────────────────────────────────────────

/** A paged list, the full list or one record of an area, not its sub-routes. */
const records = (...areas: string[]) =>
  new RegExp(`^/api/(?:${areas.join("|")})(?:/paged|/\\d+)?/?$`);

const PEOPLE = /^\/api\/people(?:\/|$)/;
const LISTINGS = records(
  "properties",
  "rentals",
  "favorites",
  "rental-favorites",
);
const PROPERTY_LIST = /^\/api\/properties(?:\/paged)?\/?$/;
const RENTAL_LIST = /^\/api\/rentals(?:\/paged)?\/?$/;
const PURCHASE_REQUESTS = /^\/api\/purchase-requests(?:\/|$)/;
const RENTAL_REQUESTS = /^\/api\/rental-requests(?:\/|$)/;
const REQUEST_LISTS = /^\/api\/(?:purchase|rental)-requests\/paged\/?$/;
const DEALS = /^\/api\/deals(?:\/|$)/;
const DEAL_LIST = /^\/api\/deals\/paged\/?$/;
const AGREEMENTS = /^\/api\/agreements(?:\/|$)/;
const LEASES = /^\/api\/leases(?:\/|$)/;
const COMMISSIONS = /^\/api\/commissions(?:\/|$)/;
const COMMISSION_REPORT = /^\/api\/reports\/financial\/commissions\/?$/;
const VOUCHERS = /^\/api\/vouchers(?:\/|$)/;
const VOUCHER_LIST = /^\/api\/vouchers\/paged\/?$/;
const COMMISSION_LIST = /^\/api\/commissions\/paged\/?$/;
const CASH_TRANSFERS = /^\/api\/cash\/transfers\/?$/;
const DOCUMENT_LIST = /^\/api\/documents\/paged\/?$/;
const FINANCE = [
  /^\/api\/accounting(?:\/|$)/,
  VOUCHERS,
  /^\/api\/cash(?:\/|$)/,
  /^\/api\/finance(?:\/|$)/,
  /^\/api\/reports\/financial(?:\/|$)/,
  /^\/api\/expense-categories(?:\/|$)/,
];
const TASKS = [
  /^\/api\/tasks(?:\/|$)/,
  /^\/api\/activities(?:\/|$)/,
  /^\/api\/(?:properties|rentals)\/\d+\/followups(?:\/|$)/,
  /^\/api\/people\/\d+\/timeline\/?$/,
];

/** Where a listing sits inside another record: a contract's context and values. */
const IN_LISTING = ["listing", "property", "rental"];
/** Where a customer sits inside a contract: its parties and their values. */
const IN_PARTY = [
  "parties",
  "party",
  "person",
  "seller",
  "buyer",
  "landlord",
  "tenant",
];

/** A voucher, journal entry or line that collects or pays a commission. */
const commissionRecord = (record: Record<string, unknown>) =>
  record.purpose === "commission" ||
  record.purpose === "employee_commission" ||
  record.source_type === "commission" ||
  record.commission_id != null ||
  record.commission_split_id != null;

export const PRIVACY_FIELDS: readonly PrivacyField[] = [
  // ─── Customers ────────────────────────────────────────────────────────
  {
    id: "people.full_name",
    module: "people",
    label: "اسم العميل",
    description:
      "في قوائم العملاء وصفحاتهم، وأينما ظهر العميل: الطلبات والصفقات والعقود والإيجارات والسندات والتقارير.",
    defaultProtected: true,
    rules: [
      {
        keys: [
          "full_name",
          "person_name",
          "client_name",
          "customer_name",
          "party_name",
          "payer_name",
          "held_for_name",
          "first_party_name",
          "second_party_name",
          "tenant_name",
          "landlord_name",
        ],
      },
    ],
    sorts: [
      { routes: [/^\/api\/people\/paged\/?$/], values: ["full_name"] },
      { routes: [REQUEST_LISTS, DOCUMENT_LIST], values: ["person_name"] },
    ],
  },
  {
    id: "people.phones",
    module: "people",
    label: "أرقام هواتف العملاء",
    defaultProtected: true,
    rules: [
      {
        keys: [
          "phone",
          "phone_primary",
          "phone_secondary",
          "person_phone",
          "client_phone",
          "tenant_phone",
        ],
      },
    ],
    sorts: [
      { routes: [/^\/api\/people\/paged\/?$/], values: ["phone_primary"] },
    ],
  },
  {
    id: "people.email",
    module: "people",
    label: "البريد الإلكتروني للعميل",
    defaultProtected: true,
    rules: [{ keys: ["email"] }],
  },
  {
    id: "people.identity",
    module: "people",
    label: "رقم الهوية وبطاقة السكن",
    defaultProtected: true,
    rules: [
      {
        keys: ["national_id", "residence_card_number", "residence_card"],
      },
    ],
  },
  {
    id: "people.address",
    module: "people",
    label: "عنوان سكن العميل",
    defaultProtected: true,
    rules: [
      { keys: ["address"], notUnder: IN_LISTING },
      {
        keys: [
          "governorate",
          "district",
          "neighborhood",
          "alley",
          "house_number",
        ],
        routes: [PEOPLE],
      },
      {
        keys: [
          "governorate",
          "district",
          "neighborhood",
          "alley",
          "house_number",
        ],
        routes: [AGREEMENTS],
        under: IN_PARTY,
      },
    ],
  },
  {
    id: "people.notes",
    module: "people",
    label: "ملاحظات العميل",
    defaultProtected: true,
    rules: [{ keys: ["notes"], routes: [records("people")] }],
  },
  {
    id: "people.person_type",
    module: "people",
    label: "نوع العميل (فرد أو شركة)",
    defaultProtected: false,
    rules: [
      { keys: ["person_type"], routes: [PEOPLE] },
      { keys: ["person_type"], routes: [AGREEMENTS], under: IN_PARTY },
    ],
    sorts: [{ routes: [/^\/api\/people\/paged\/?$/], values: ["person_type"] }],
  },
  {
    id: "people.roles",
    module: "people",
    label: "صفات العميل ومصدره",
    defaultProtected: false,
    rules: [
      {
        keys: ["roles", "implied_roles", "source"],
        routes: [records("people")],
      },
    ],
  },

  // ─── Listings ─────────────────────────────────────────────────────────
  {
    id: "listings.name",
    module: "listings",
    label: "اسم العرض",
    defaultProtected: false,
    rules: [
      { keys: ["name"], routes: [LISTINGS] },
      { keys: ["listing_name", "property_name", "rental_name"] },
      { keys: ["name", "title"], routes: [AGREEMENTS], under: IN_LISTING },
    ],
    sorts: [{ routes: [PROPERTY_LIST, RENTAL_LIST], values: ["name"] }],
  },
  {
    id: "listings.property_type",
    module: "listings",
    label: "نوع العقار",
    defaultProtected: false,
    rules: [
      {
        keys: ["property_type", "legal_type", "pricing_method"],
        routes: [LISTINGS],
      },
      { keys: ["property_type", "legal_type", "type"], under: IN_LISTING },
      { keys: ["legal_type"] },
    ],
    sorts: [
      { routes: [PROPERTY_LIST, RENTAL_LIST], values: ["property_type"] },
    ],
  },
  {
    id: "listings.area",
    module: "listings",
    label: "مساحة العقار",
    defaultProtected: false,
    rules: [
      { keys: ["area_value", "area_unit"], routes: [LISTINGS] },
      { keys: ["area_value", "area_unit", "area"], under: IN_LISTING },
    ],
    sorts: [{ routes: [PROPERTY_LIST, RENTAL_LIST], values: ["area"] }],
    filters: [
      {
        routes: [PROPERTY_LIST, RENTAL_LIST],
        params: ["area_min", "area_max"],
      },
    ],
  },
  {
    id: "listings.price",
    module: "listings",
    label: "السعر المطلوب",
    defaultProtected: false,
    rules: [
      { keys: ["total_price", "unit_price", "rent_price", "price"] },
      { keys: ["listed_price"], under: IN_LISTING },
    ],
    sorts: [
      { routes: [PROPERTY_LIST], values: ["total_price"] },
      { routes: [RENTAL_LIST], values: ["rent_price"] },
    ],
    filters: [
      { routes: [PROPERTY_LIST], params: ["price_min", "price_max"] },
      { routes: [RENTAL_LIST], params: ["rent_price_min", "rent_price_max"] },
    ],
  },
  {
    id: "listings.location",
    module: "listings",
    label: "الموقع العام (المحافظة والقضاء والحي)",
    defaultProtected: false,
    rules: [
      {
        keys: [
          "governorate",
          "district",
          "neighborhood",
          "city",
          "governorate_text",
          "district_text",
          "neighborhood_text",
          "governorate_name",
          "district_name",
          "neighborhood_name",
        ],
        routes: [LISTINGS],
      },
      { keys: ["governorate", "district", "neighborhood"], under: IN_LISTING },
    ],
    sorts: [{ routes: [PROPERTY_LIST, RENTAL_LIST], values: ["district"] }],
    filters: [{ routes: [PROPERTY_LIST], params: ["district"] }],
  },
  {
    id: "listings.address",
    module: "listings",
    label: "العنوان التفصيلي ورقم القطعة",
    defaultProtected: true,
    rules: [
      {
        keys: [
          "address_details",
          "plot_number",
          "plot_letter",
          "subdistrict_number",
          "subdistrict_name",
          "mahalla",
          "nearest_landmark",
        ],
      },
      { keys: ["alley", "house_number"], routes: [LISTINGS] },
      {
        keys: [
          "alley",
          "house_number",
          "plot",
          "subdistrict",
          "landmark",
          "address",
        ],
        under: IN_LISTING,
      },
    ],
    filters: [
      { routes: [PROPERTY_LIST], params: ["plot_number", "plot_letter"] },
    ],
  },
  {
    id: "listings.coordinates",
    module: "listings",
    label: "الإحداثيات ورابط الخريطة",
    defaultProtected: true,
    rules: [{ keys: ["latitude", "longitude", "location_link"] }],
  },
  {
    id: "listings.specs",
    module: "listings",
    label: "مواصفات العقار",
    description:
      "الغرف والحمامات والطوابق والواجهة والنزال وعرض الشارع والمميزات.",
    defaultProtected: false,
    rules: [
      {
        keys: [
          "rooms_count",
          "bathrooms_count",
          "floors_count",
          "street_width",
          "frontage",
          "nazal",
          "amenities",
          "other_details",
          "is_negotiable",
        ],
        routes: [LISTINGS],
      },
      {
        keys: [
          "rooms_count",
          "bathrooms_count",
          "floors_count",
          "street_width",
          "frontage",
          "nazal",
          "other_details",
          "rooms",
          "bathrooms",
          "floors",
          "details",
        ],
        under: IN_LISTING,
      },
    ],
    sorts: [
      { routes: [RENTAL_LIST], values: ["rooms_count", "bathrooms_count"] },
    ],
    filters: [
      {
        routes: [RENTAL_LIST],
        params: ["rooms_count", "bathrooms_count", "floors_count", "amenities"],
      },
    ],
  },
  {
    id: "listings.status",
    module: "listings",
    label: "حالة العرض",
    defaultProtected: false,
    rules: [{ keys: ["status"], routes: [LISTINGS] }],
    sorts: [{ routes: [PROPERTY_LIST, RENTAL_LIST], values: ["status"] }],
    filters: [{ routes: [PROPERTY_LIST, RENTAL_LIST], params: ["status"] }],
  },
  {
    id: "listings.owner_name",
    module: "listings",
    label: "اسم المالك",
    description: "اسم مالك العرض كما سُجّل في العرض، وفي الصفقات والمطابقات.",
    defaultProtected: true,
    rules: [{ keys: ["owner_name"] }],
    sorts: [{ routes: [PROPERTY_LIST, RENTAL_LIST], values: ["owner_name"] }],
  },
  {
    id: "listings.owner_phone",
    module: "listings",
    label: "هاتف المالك",
    defaultProtected: true,
    rules: [{ keys: ["owner_phone"] }],
  },
  {
    id: "listings.owner_notes",
    module: "listings",
    label: "ملاحظات المالك",
    defaultProtected: true,
    rules: [{ keys: ["owner_notes"] }],
  },
  {
    id: "listings.notes",
    module: "listings",
    label: "ملاحظات العرض",
    defaultProtected: false,
    rules: [{ keys: ["notes"], routes: [LISTINGS] }],
  },

  // ─── Requests ─────────────────────────────────────────────────────────
  {
    id: "requests.budget",
    module: "requests",
    label: "ميزانية الطلب",
    defaultProtected: false,
    rules: [{ keys: ["budget_min", "budget_max"] }],
    sorts: [{ routes: [REQUEST_LISTS], values: ["budget_max"] }],
  },
  {
    id: "requests.criteria",
    module: "requests",
    label: "مواصفات العقار المطلوب",
    defaultProtected: false,
    rules: [
      {
        keys: [
          "property_type",
          "rent_period",
          "area_unit",
          "area_min",
          "area_max",
          "rooms_count",
          "bathrooms_count",
          "floors_count",
          "amenities",
        ],
        routes: [PURCHASE_REQUESTS, RENTAL_REQUESTS],
      },
    ],
    sorts: [
      { routes: [REQUEST_LISTS], values: ["property_type", "rent_period"] },
    ],
  },
  {
    id: "requests.location",
    module: "requests",
    label: "المنطقة المطلوبة",
    defaultProtected: false,
    rules: [
      {
        keys: ["governorate", "district", "neighborhood"],
        routes: [PURCHASE_REQUESTS, RENTAL_REQUESTS],
      },
    ],
    sorts: [{ routes: [REQUEST_LISTS], values: ["district"] }],
  },
  {
    id: "requests.notes",
    module: "requests",
    label: "ملاحظات الطلب ومتطلباته الأخرى",
    defaultProtected: false,
    rules: [
      {
        keys: ["notes", "other_requirements"],
        routes: [PURCHASE_REQUESTS, RENTAL_REQUESTS],
      },
      { keys: ["other_requirements"] },
    ],
  },

  // ─── Deals ────────────────────────────────────────────────────────────
  {
    id: "deals.title",
    module: "deals",
    label: "عنوان الصفقة",
    defaultProtected: false,
    rules: [{ keys: ["title"], routes: [DEALS] }],
  },
  {
    id: "deals.asking_price",
    module: "deals",
    label: "السعر المطلوب في الصفقة",
    defaultProtected: false,
    rules: [{ keys: ["asking_price", "asking_total"] }],
    sorts: [{ routes: [DEAL_LIST], values: ["asking_price"] }],
  },
  {
    id: "deals.agreed_price",
    module: "deals",
    label: "السعر المتفق عليه والعروض",
    description: "السعر المتفق عليه ومبالغ العروض المقدّمة في التفاوض.",
    defaultProtected: true,
    rules: [
      { keys: ["agreed_price", "agreed_total"] },
      { keys: ["amount"], routes: [DEALS], under: ["offers"] },
    ],
    sorts: [{ routes: [DEAL_LIST], values: ["agreed_price"] }],
  },
  {
    id: "deals.notes",
    module: "deals",
    label: "ملاحظات الصفقة",
    defaultProtected: true,
    rules: [{ keys: ["notes"], routes: [records("deals")] }],
  },
  {
    id: "deals.lost_reason",
    module: "deals",
    label: "سبب خسارة الصفقة",
    defaultProtected: false,
    rules: [{ keys: ["lost_reason", "reason"], routes: [DEALS] }],
  },

  // ─── Commissions ──────────────────────────────────────────────────────
  {
    id: "commissions.amounts",
    module: "commissions",
    label: "مبالغ العمولات وحصص الموظفين",
    description:
      "العمولة المتوقعة في الصفقات وعمولة العقد، وسجل العمولات وحصص الموظفين وتقرير العمولات، وسندات العمولات وقيودها.",
    defaultProtected: true,
    rules: [
      {
        keys: [
          "expected_commission",
          "expected_commission_total",
          "commission",
          "commission_words",
          "commission_terms",
          "commission_recorded",
          "commission_outstanding",
          "commission_collected",
          "commissions_collected",
          "commissions_outstanding",
          "commissions_payable",
          "commission_iqd",
          "commission_usd",
          "employee_shares",
          "employee_shares_ledger",
        ],
      },
      { money: true, routes: [COMMISSIONS, COMMISSION_REPORT] },
      { money: true, routes: FINANCE, when: commissionRecord },
    ],
    sorts: [{ routes: [COMMISSION_LIST], values: ["amount"] }],
  },

  // ─── Contracts ────────────────────────────────────────────────────────
  {
    id: "agreements.amounts",
    module: "agreements",
    label: "مبالغ العقود",
    description:
      "ثمن البيع والمقدّم والأقساط وبدل الإيجار والتأمين في العقود وجداول دفعاتها.",
    defaultProtected: true,
    rules: [
      {
        keys: ["sale_price", "down_payment", "rent_amount", "deposit"],
        routes: [AGREEMENTS],
      },
      {
        keys: [
          "price",
          "price_words",
          "down_payment",
          "down_payment_words",
          "remaining",
          "remaining_words",
          "amount",
          "amount_words",
          "total",
          "deposit",
          "deposit_words",
        ],
        routes: [AGREEMENTS],
        under: ["sale", "installment", "rent", "schedule"],
      },
    ],
  },
  {
    id: "agreements.conditions",
    module: "agreements",
    label: "شروط العقود المكتوبة",
    description: "شروط الدفع والتسليم والتأخير والتجديد والمرافق والاستعمال.",
    defaultProtected: false,
    rules: [
      {
        keys: [
          "payment_terms",
          "delivery_terms",
          "late_terms",
          "renewal_terms",
          "utilities_terms",
          "permitted_use",
          "utilities",
        ],
        routes: [AGREEMENTS],
      },
    ],
  },
  {
    id: "agreements.representatives",
    module: "agreements",
    label: "الوكلاء والشهود",
    defaultProtected: true,
    rules: [
      {
        keys: [
          "representatives",
          "witnesses",
          "representative_name",
          "representative_capacity",
        ],
        routes: [AGREEMENTS],
      },
    ],
  },

  // ─── Leases ───────────────────────────────────────────────────────────
  {
    id: "leases.amounts",
    module: "leases",
    label: "بدل الإيجار والتأمين وأقساطه",
    defaultProtected: true,
    rules: [
      { keys: ["rent_amount", "deposit", "deposit_held", "total_rent"] },
      { money: true, routes: [LEASES] },
    ],
  },
  {
    id: "leases.notes",
    module: "leases",
    label: "ملاحظات عقد الإيجار",
    defaultProtected: false,
    rules: [{ keys: ["notes"], routes: [LEASES] }],
  },

  // ─── Accounting ───────────────────────────────────────────────────────
  {
    id: "accounting.amounts",
    module: "accounting",
    label: "المبالغ في الحسابات",
    description:
      "مبالغ السندات والقيود وأرصدة الصناديق والتقارير المالية وأرقام المال في لوحة التحكم. إيراد العمولات يظهر فيها ما لم تُخفَ هي أيضاً.",
    defaultProtected: false,
    rules: [
      { money: true, routes: FINANCE },
      { money: true, routes: [/^\/api\/dashboard(?:\/|$)/], under: ["money"] },
    ],
    sorts: [{ routes: [VOUCHER_LIST, CASH_TRANSFERS], values: ["amount"] }],
  },
  {
    id: "accounting.descriptions",
    module: "accounting",
    label: "البيان والمرجع وملاحظات السندات",
    defaultProtected: false,
    rules: [
      { keys: ["description", "memo", "reference", "notes"], routes: FINANCE },
    ],
  },

  // ─── Tasks ────────────────────────────────────────────────────────────
  {
    id: "tasks.notes",
    module: "tasks",
    label: "نص المتابعة ونتيجتها",
    defaultProtected: false,
    rules: [{ keys: ["notes", "outcome"], routes: TASKS }],
  },

  // ─── Documents ────────────────────────────────────────────────────────
  {
    id: "documents.number",
    module: "documents",
    label: "رقم المستمسك",
    defaultProtected: true,
    rules: [{ keys: ["document_number"] }],
    sorts: [{ routes: [DOCUMENT_LIST], values: ["document_number"] }],
  },
  {
    id: "documents.name",
    module: "documents",
    label: "اسم المستند",
    defaultProtected: false,
    rules: [{ keys: ["document_name"] }],
    sorts: [{ routes: [DOCUMENT_LIST], values: ["document_name"] }],
  },
  {
    id: "documents.notes",
    module: "documents",
    label: "ملاحظات المستند",
    defaultProtected: false,
    rules: [{ keys: ["notes"], routes: [/^\/api\/documents(?:\/|$)/] }],
  },
];

export const PRIVACY_FIELD_IDS = new Set(
  PRIVACY_FIELDS.map((field) => field.id),
);

export function defaultPrivacyFields(): Record<string, boolean> {
  return Object.fromEntries(
    PRIVACY_FIELDS.map((field) => [field.id, field.defaultProtected]),
  );
}

/**
 * Responses that are never business data: the office's own profile, sign-in,
 * users and roles, setup, backups and the privacy settings themselves.
 */
export const UNMASKED_ROUTES = [
  /^\/api\/(?:office|auth|privacy|users|roles|permissions|setup|backup|health|remote-access|locations)(?:\/|$)/,
];

/** Values under these keys are the office's own details, never a customer's. */
export const UNMASKED_SUBTREES = new Set(["company", "office"]);
