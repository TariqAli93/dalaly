import assert from "node:assert/strict";
import test from "node:test";
import {
  containsMask,
  maskPayload,
  maskPlanFor,
  restoreMasked,
} from "../src/modules/privacy/privacy.mask.js";
import {
  MASK,
  PRIVACY_FIELDS,
  PRIVACY_MODULES,
  defaultPrivacyFields,
} from "../src/modules/privacy/privacy.registry.js";

// The masking rules without a database: which keys a policy hides on which
// routes, nested records, contract values, amounts, and how a masked value
// sent back by a form is put back.

const defaults = new Set(
  Object.entries(defaultPrivacyFields())
    .filter(([, hidden]) => hidden)
    .map(([id]) => id),
);
const mask = (path: string, payload: unknown, hidden: ReadonlySet<string> = defaults) =>
  maskPayload(payload, maskPlanFor(path, hidden)) as Record<string, any>;

test("every field has a stable id, a module, a label and a rule", () => {
  const ids = new Set<string>();
  const modules = new Set(PRIVACY_MODULES.map((module) => module.id));
  for (const field of PRIVACY_FIELDS) {
    assert.match(field.id, /^[a-z]+\.[a-z_]+$/, field.id);
    assert.ok(!ids.has(field.id), `duplicate ${field.id}`);
    ids.add(field.id);
    assert.ok(modules.has(field.module), field.id);
    assert.ok(field.id.startsWith(`${field.module}.`), field.id);
    assert.ok(/[؀-ۿ]/.test(field.label), `${field.id} has an Arabic label`);
    assert.ok(field.rules.length > 0, field.id);
  }
  for (const module of PRIVACY_MODULES)
    assert.ok(PRIVACY_FIELDS.some((field) => field.module === module.id), `${module.id} has fields`);
});

test("no secret or technical key is a business field", () => {
  const keys = PRIVACY_FIELDS.flatMap((field) => field.rules.flatMap((rule) => rule.keys ?? []));
  for (const key of ["id", "code", "pin", "pin_hash", "token", "token_hash", "password", "username", "display_name", "created_at", "updated_at", "user_name"])
    assert.ok(!keys.includes(key), key);
});

test("the defaults hide people's details and owners, and show the listing itself", () => {
  const property = mask("/api/properties/7", {
    id: 7,
    code: "H-0001",
    name: "بيت",
    property_type: "بيت",
    area_value: "200.00",
    total_price: "150000000.00",
    governorate: "بغداد",
    rooms_count: 4,
    status: "available",
    owner_name: "أحمد",
    owner_phone: "07700000001",
    owner_notes: "سري",
    address_details: "الكرادة، قرب الجسر",
    latitude: 33.3,
    longitude: 44.4,
    notes: "ملاحظة عامة",
  });
  assert.deepEqual(
    [property.owner_name, property.owner_phone, property.owner_notes, property.address_details, property.latitude, property.longitude],
    [MASK, MASK, MASK, MASK, MASK, MASK],
  );
  assert.equal(property.id, 7);
  assert.equal(property.code, "H-0001");
  assert.equal(property.property_type, "بيت");
  assert.equal(property.total_price, "150000000.00");
  assert.equal(property.governorate, "بغداد");
  assert.equal(property.rooms_count, 4);
  assert.equal(property.notes, "ملاحظة عامة");
});

test("the mask is fixed and empty values stay empty", () => {
  const result = mask("/api/people/1", {
    full_name: "ا",
    phone_primary: "07700000000000000",
    phone_secondary: null,
    email: "",
    national_id: undefined,
  });
  assert.equal(result.full_name, MASK);
  assert.equal(result.phone_primary, MASK);
  assert.equal(result.phone_secondary, null);
  assert.equal(result.email, "");
  assert.equal(result.national_id, undefined);
});

test("nested records, related names and audit rows in camelCase are masked", () => {
  const deal = mask("/api/deals/3", {
    client_name: "سارة",
    client_phone: "0770",
    owner_name: "أحمد",
    asking_price: "100.00",
    agreed_price: "90.00",
    expected_commission: "2.00",
    offers: [{ amount: "95.00", created_by_name: "موظف" }],
    stage_history: [{ reason: "سبب", user_name: "موظف" }],
  });
  assert.equal(deal.client_name, MASK);
  assert.equal(deal.owner_name, MASK);
  assert.equal(deal.asking_price, "100.00");
  assert.equal(deal.agreed_price, MASK);
  assert.equal(deal.expected_commission, MASK);
  assert.equal(deal.offers[0].amount, MASK);
  assert.equal(deal.offers[0].created_by_name, "موظف", "staff names are not customer data");

  const audit = mask("/api/people/1/audit", [
    { action: "updated", old_value: { fullName: "قديم", phonePrimary: "0771" }, new_value: { full_name: "جديد" } },
  ]);
  assert.equal(audit[0].old_value.fullName, MASK);
  assert.equal(audit[0].old_value.phonePrimary, MASK);
  assert.equal(audit[0].new_value.full_name, MASK);
});

test("a key means a field only where the rule says so", () => {
  // A request's and a listing's notes are different fields from a customer's.
  const listing = mask("/api/properties/paged", { items: [{ notes: "عام", owner_notes: "سري" }] });
  assert.equal(listing.items[0].notes, "عام");
  assert.equal(listing.items[0].owner_notes, MASK);
  const person = mask("/api/people/paged", { items: [{ notes: "سري", governorate: "بغداد" }] });
  assert.equal(person.items[0].notes, MASK);
  assert.equal(person.items[0].governorate, MASK, "a customer's governorate is part of their address");
  const followups = mask("/api/properties/1/followups", [{ notes: "اتصال" }]);
  assert.equal(followups[0].notes, "اتصال", "a follow-up is a task, not the listing");
});

test("the office's own details are never masked", () => {
  assert.equal(mask("/api/office", { owner_name: "صاحب المكتب", phone_primary: "0780" }).owner_name, "صاحب المكتب");
  const voucher = mask("/api/vouchers/1", { party_name: "زبون", office: { owner_name: "صاحب المكتب", phone_primary: "0780" } });
  assert.equal(voucher.party_name, MASK);
  assert.equal(voucher.office.owner_name, "صاحب المكتب");
  const values = mask("/api/agreements/1", { values: { "company.phone": "0780", "seller.phone": "0771" } });
  assert.equal(values.values["company.phone"], "0780");
  assert.equal(values.values["seller.phone"], MASK);
});

test("contract values are masked by their path", () => {
  const contract = mask("/api/agreements/4", {
    terms: { sale_price: 1000, down_payment: 100, payment_terms: "نقداً", commission: 20 },
    context: {
      parties: { seller: { full_name: "أحمد", governorate: "بغداد", person_type: "individual" } },
      listing: { governorate: "بغداد", address_details: "الكرادة", total_price: 1000 },
    },
    values: {
      "seller.full_name": "أحمد",
      "seller.governorate": "بغداد",
      "property.governorate": "بغداد",
      "property.address": "بغداد، الكرادة",
      "property.type": "بيت",
      "sale.price": "1,000",
      "sale.price_words": "فقط ألف",
      "contract.commission": "20",
      "contract.number": "C-1",
      "rent.start_date": "2026/01/01",
    },
    schedule: [{ index: 1, amount: 100, due_date: "2026-01-01" }],
  });
  assert.equal(contract.terms.sale_price, MASK);
  assert.equal(contract.terms.payment_terms, "نقداً");
  assert.equal(contract.terms.commission, MASK);
  assert.equal(contract.context.parties.seller.full_name, MASK);
  assert.equal(contract.context.parties.seller.governorate, MASK);
  assert.equal(contract.context.parties.seller.person_type, "individual");
  assert.equal(contract.context.listing.governorate, "بغداد");
  assert.equal(contract.context.listing.address_details, MASK);
  assert.equal(contract.values["seller.full_name"], MASK);
  assert.equal(contract.values["seller.governorate"], MASK);
  assert.equal(contract.values["property.governorate"], "بغداد");
  assert.equal(contract.values["property.address"], MASK);
  assert.equal(contract.values["property.type"], "بيت");
  assert.equal(contract.values["sale.price"], MASK);
  assert.equal(contract.values["sale.price_words"], MASK);
  assert.equal(contract.values["contract.commission"], MASK);
  assert.equal(contract.values["contract.number"], "C-1");
  assert.equal(contract.schedule[0].amount, MASK);
  assert.equal(contract.schedule[0].due_date, "2026-01-01");
});

test("amounts: commissions everywhere they show, the rest of the ledger only when hidden", () => {
  const vouchers = mask("/api/vouchers/paged", {
    items: [
      { purpose: "commission", amount: "500.00", commission_id: 1 },
      { purpose: "rent", amount: "700.00", commission_id: null },
    ],
  });
  assert.equal(vouchers.items[0].amount, MASK);
  assert.equal(vouchers.items[1].amount, "700.00");
  const report = mask("/api/reports/financial/commissions", { sections: [{ totals: { recorded: "10.00" }, rate: 2 }] });
  assert.equal(report.sections[0].totals.recorded, MASK);
  assert.equal(report.sections[0].rate, 2, "counts and rates are not amounts");

  const all = new Set([...defaults, "accounting.amounts"]);
  const trial = mask("/api/reports/financial/trial-balance", { rows: [{ code: "1100", debit: "10.00", count: 3 }] }, all);
  assert.equal(trial.rows[0].debit, MASK);
  assert.equal(trial.rows[0].code, "1100");
  const dashboard = mask("/api/dashboard/business", { money: { currencies: [{ revenue: "5.00", commissions_open: 2 }] }, tasks: { total: 1 } }, all);
  assert.equal(dashboard.money.currencies[0].revenue, MASK);
  assert.equal(dashboard.money.currencies[0].commissions_open, 2);
});

test("unmasked routes, an empty policy and an unlock leave the payload alone", () => {
  const payload = { full_name: "أحمد" };
  assert.equal(mask("/api/users", payload), payload);
  assert.equal(mask("/api/privacy/status", payload), payload);
  assert.equal(mask("/api/people/1", payload, new Set()), payload);
});

test("dates and other objects pass through", () => {
  const date = new Date();
  const result = mask("/api/people/1", { created_at: date, full_name: "x", roles: ["buyer"] });
  assert.equal(result.created_at, date);
  assert.deepEqual(result.roles, ["buyer"]);
});

test("a masked value sent back is replaced by the stored one", () => {
  const stored = { full_name: "أحمد", phone_primary: "0770", terms: { sale_price: 1000, representatives: { seller: { name: "وكيل" } } } };
  const restored = restoreMasked(
    {
      full_name: MASK,
      phone_primary: "0799",
      notes: MASK,
      terms: { sale_price: MASK, representatives: MASK, payment_terms: "نقداً" },
      list: [MASK, "a"],
    },
    stored,
  ) as Record<string, any>;
  assert.equal(restored.full_name, "أحمد");
  assert.equal(restored.phone_primary, "0799", "a value typed over the mask is kept");
  assert.ok(!("notes" in restored), "a mask with nothing stored is left out");
  assert.equal(restored.terms.sale_price, 1000);
  assert.deepEqual(restored.terms.representatives, { seller: { name: "وكيل" } });
  assert.equal(restored.terms.payment_terms, "نقداً");
  assert.deepEqual(restored.list, ["a"]);
  assert.ok(!containsMask(restored));
  assert.deepEqual(restoreMasked({ owner_name: MASK, asking_price: MASK }, null), {});
});
