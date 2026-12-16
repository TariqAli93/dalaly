import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { pool } from "../src/infrastructure/database/pool.js";
import { MASK, PRIVACY_FIELDS } from "../src/modules/privacy/privacy.registry.js";
import { removalTestContext } from "./removal-test-context.js";

// Needs PostgreSQL (DB_* from .env); creates and drops its own dalaly_removal_test_* database.
// Field privacy end to end: the shipped defaults, masking in every kind of
// response, unlocking with the PIN, its throttle, expiry and revocation, and
// the indirect paths (search, sort, filters, edits, duplicates, exports).

type Json = Record<string, any>;

test("field privacy", async (t) => {
  const ctx = await removalTestContext("privacy", { privacy: "default" });
  try {
    const inject = (
      method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
      url: string,
      options: { token?: string | null; body?: unknown } = {},
    ) => {
      const token = options.token === undefined ? ctx.token : options.token;
      return ctx.app.inject({
        method,
        url,
        ...(options.body === undefined ? {} : { payload: JSON.stringify(options.body) }),
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(options.body === undefined ? {} : { "content-type": "application/json" }),
        },
      });
    };
    const json = async (method: Parameters<typeof inject>[0], url: string, options: Parameters<typeof inject>[2] = {}) => {
      const result = await inject(method, url, options);
      assert.ok(result.statusCode < 300, `${method} ${url} → ${result.statusCode} ${result.body}`);
      return result.statusCode === 204 ? null : (result.json() as Json);
    };
    const signIn = async (username: string, pin: string) => {
      const result = await inject("POST", "/api/auth/login", { token: null, body: { username, pin } });
      assert.equal(result.statusCode, 200, result.body);
      return (result.json() as { token: string }).token;
    };
    const auditActions = async () =>
      (
        await pool.query<{ action: string; new_value: Json }>(
          "SELECT action, new_value FROM audit_logs WHERE entity_type = 'privacy' ORDER BY id",
        )
      ).rows;
    const person = ctx.people[0]!;
    /** Runs `work` unlocked, and locks again whatever happens. */
    const unlocked = async (work: () => Promise<void>) => {
      await json("POST", "/api/privacy/unlock", { body: { pin: "1234" } });
      try {
        await work();
      } finally {
        await json("POST", "/api/privacy/lock");
      }
    };

    // A second, ordinary user: every permission except the Super Admin role.
    const staffRole = (
      await pool.query<{ id: string }>(
        "INSERT INTO roles(name, description) VALUES('Staff', 'all permissions') RETURNING id",
      )
    ).rows[0]!.id;
    await pool.query(
      "INSERT INTO role_permissions(role_id, permission_id) SELECT $1, id FROM permissions",
      [staffRole],
    );
    const created = await json("POST", "/api/users", {
      body: { username: "staff", display_name: "موظف", pin: "5678", role_ids: [Number(staffRole)] },
    });
    assert.ok(created);
    const staffToken = await signIn("staff", "5678");

    await t.test("the shipped defaults hide personal and financial fields and show the listing", async () => {
      const status = await json("GET", "/api/privacy/status");
      assert.equal(status!.can_manage, true);
      assert.equal(status!.unlocked, false);
      const hidden = new Set(status!.hidden_fields as string[]);
      for (const id of [
        "people.full_name",
        "people.phones",
        "people.identity",
        "people.address",
        "people.notes",
        "listings.owner_name",
        "listings.owner_phone",
        "listings.address",
        "commissions.amounts",
        "agreements.amounts",
      ])
        assert.ok(hidden.has(id), id);
      for (const id of ["listings.property_type", "listings.area", "listings.price", "listings.location", "listings.specs", "listings.status"])
        assert.ok(!hidden.has(id), id);
    });

    await t.test("hidden fields are masked for everyone, Super Admin included", async () => {
      for (const token of [ctx.token, staffToken]) {
        const one = await json("GET", `/api/people/${person.id}`, { token });
        assert.equal(one!.full_name, MASK);
        assert.equal(one!.phone_primary, MASK);
        assert.equal(one!.national_id, MASK);
        assert.equal(one!.address, MASK);
        assert.equal(one!.code, person.code, "codes are not business data");
        assert.equal(one!.phone_secondary, null, "an empty value stays empty");

        const property = await json("GET", `/api/properties/${ctx.property.id}`, { token });
        assert.equal(property!.owner_name, MASK);
        assert.equal(property!.owner_phone, MASK);
        assert.equal(property!.address_details, MASK);
        assert.equal(property!.property_type, "بيت");
        assert.equal(property!.total_price, "150000000.00");
        assert.equal(property!.governorate, "بغداد");
      }
    });

    await t.test("the mask hides the value's length and form", async () => {
      const page = await json("GET", "/api/people/paged?page_size=100");
      for (const row of page!.items) {
        assert.equal(row.full_name, MASK);
        assert.equal(row.phone_primary, MASK);
      }
    });

    await t.test("nested and related records are masked too", async () => {
      const rentals = await json("GET", "/api/rentals/paged");
      assert.equal(rentals!.items[0].owner_name, MASK);
      const audit = await inject("GET", `/api/properties/${ctx.property.id}/audit`);
      if (audit.statusCode === 200) assert.ok(!audit.body.includes("07700000001"));
      // A raw dump of every list the renderer reads holds no protected value.
      for (const url of [
        "/api/people",
        "/api/properties",
        "/api/rentals",
        "/api/dashboard/overview",
        "/api/dashboard/matching",
        "/api/dashboard/alerts",
      ]) {
        const body = (await inject("GET", url)).body;
        for (const secret of ["أحمد المالك", "07700000001", "1111111111", "الكرادة"])
          assert.ok(!body.includes(secret), `${url} leaks ${secret}`);
      }
    });

    await t.test("only a Super Admin may unlock, and only with the right PIN", async () => {
      const forbidden = await inject("POST", "/api/privacy/unlock", { token: staffToken, body: { pin: "5678" } });
      assert.equal(forbidden.statusCode, 403);
      assert.equal((forbidden.json() as Json).code, "PRIVACY_FORBIDDEN");
      const settings = await inject("GET", "/api/privacy/settings", { token: staffToken });
      assert.equal(settings.statusCode, 403);

      const wrong = await inject("POST", "/api/privacy/unlock", { body: { pin: "0000" } });
      assert.equal(wrong.statusCode, 400);
      assert.equal((wrong.json() as Json).code, "INVALID_PIN");
      assert.equal((await json("GET", "/api/privacy/status"))!.unlocked, false);
      assert.equal((await json("GET", `/api/people/${person.id}`))!.full_name, MASK);

      const unlocked = await json("POST", "/api/privacy/unlock", { body: { pin: "1234" } });
      assert.equal(unlocked!.unlocked, true);
      const expires = Date.parse(unlocked!.expires_at) - Date.parse(unlocked!.server_time);
      assert.ok(expires > 4.9 * 60_000 && expires <= 5 * 60_000, "five minutes by default");
      assert.equal((await json("GET", `/api/people/${person.id}`))!.full_name, "أحمد المالك");
      assert.equal((await json("GET", `/api/people/${person.id}`, { token: staffToken }))!.full_name, MASK, "other sessions stay locked");
    });

    await t.test("an unlock belongs to its session", async () => {
      const otherAdminSession = await signIn("removal_admin", "1234");
      assert.equal((await json("GET", `/api/people/${person.id}`, { token: otherAdminSession }))!.full_name, MASK);
      await json("POST", "/api/auth/logout", { token: otherAdminSession });
    });

    await t.test("locking hides the values again at once", async () => {
      await json("POST", "/api/privacy/lock");
      assert.equal((await json("GET", `/api/people/${person.id}`))!.full_name, MASK);
      assert.equal((await json("GET", "/api/privacy/status"))!.unlocked, false);
    });

    await t.test("logging out ends the unlock", async () => {
      const session = await signIn("removal_admin", "1234");
      await json("POST", "/api/privacy/unlock", { token: session, body: { pin: "1234" } });
      assert.equal((await json("GET", `/api/people/${person.id}`, { token: session }))!.full_name, "أحمد المالك");
      await json("POST", "/api/auth/logout", { token: session });
      const actions = (await auditActions()).filter((row) => row.new_value?.reason === "logout");
      assert.equal(actions.length, 1);
    });

    await t.test("losing the Super Admin role ends the unlock", async () => {
      const adminRole = (await pool.query<{ id: string }>("SELECT id FROM roles WHERE name = 'Super Admin'")).rows[0]!.id;
      const second = await json("POST", "/api/users", {
        body: { username: "second_admin", display_name: "مدير ثان", pin: "2468", role_ids: [Number(adminRole)] },
      });
      const session = await signIn("second_admin", "2468");
      await json("POST", "/api/privacy/unlock", { token: session, body: { pin: "2468" } });
      assert.equal((await json("GET", `/api/people/${person.id}`, { token: session }))!.full_name, "أحمد المالك");
      await pool.query("DELETE FROM user_roles WHERE user_id = $1 AND role_id = $2", [second!.id ?? second!.user?.id, adminRole]);
      await pool.query("INSERT INTO user_roles(user_id, role_id) VALUES($1, $2)", [second!.id ?? second!.user?.id, staffRole]);
      assert.equal((await json("GET", `/api/people/${person.id}`, { token: session }))!.full_name, MASK);
      assert.equal((await json("GET", "/api/privacy/status", { token: session }))!.unlocked, false);
    });

    await t.test("an unlock expires on its own", async (st) => {
      st.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
      try {
        await json("POST", "/api/privacy/unlock", { body: { pin: "1234" } });
        assert.equal((await json("GET", `/api/people/${person.id}`))!.full_name, "أحمد المالك");
        st.mock.timers.tick(5 * 60_000 + 1);
        assert.equal((await json("GET", `/api/people/${person.id}`))!.full_name, MASK);
        assert.ok((await auditActions()).some((row) => row.action === "privacy_auto_locked" && row.new_value?.reason === "expired"));
      } finally {
        st.mock.timers.reset();
      }
    });

    await t.test("changing the policy needs the PIN, applies at once and ends unlocks", async () => {
      await json("POST", "/api/privacy/unlock", { body: { pin: "1234" } });
      const fields = Object.fromEntries(PRIVACY_FIELDS.map((field) => [field.id, field.defaultProtected]));
      const refused = await inject("PUT", "/api/privacy/settings", {
        body: { pin: "9999", fields: { ...fields, "listings.price": true }, unlock_minutes: 10 },
      });
      assert.equal(refused.statusCode, 400);
      assert.equal((await json("GET", `/api/properties/${ctx.property.id}`))!.owner_name, "أحمد المالك", "a refused change keeps the unlock");

      await json("PUT", "/api/privacy/settings", {
        body: { pin: "1234", fields: { ...fields, "listings.price": true, "people.full_name": false }, unlock_minutes: 10 },
      });
      const status = await json("GET", "/api/privacy/status");
      assert.equal(status!.unlocked, false, "a policy change ends every unlock");
      assert.equal(status!.unlock_minutes, 10);
      const property = await json("GET", `/api/properties/${ctx.property.id}`);
      assert.equal(property!.total_price, MASK);
      assert.equal(property!.owner_name, MASK);
      assert.equal((await json("GET", `/api/people/${person.id}`))!.full_name, "أحمد المالك");

      const settings = await json("GET", "/api/privacy/settings");
      const priceField = settings!.modules.flatMap((module: Json) => module.fields).find((field: Json) => field.id === "listings.price");
      assert.deepEqual([priceField.protected, priceField.default_protected], [true, false]);
      const changed = (await auditActions()).find((row) => row.action === "privacy_settings_changed");
      assert.ok(changed?.new_value.changed_fields.some((item: Json) => item.id === "listings.price" && item.hidden === true));
    });

    await t.test("the policy persists and reset restores the defaults", async () => {
      const stored = (await pool.query("SELECT value FROM app_settings WHERE key = 'privacy.fields'")).rows[0]!.value;
      assert.equal(stored["listings.price"], true);
      await json("POST", "/api/privacy/settings/reset", { body: { pin: "1234" } });
      const status = await json("GET", "/api/privacy/status");
      assert.equal(status!.unlock_minutes, 5);
      assert.ok(status!.hidden_fields.includes("people.full_name"));
      assert.ok(!status!.hidden_fields.includes("listings.price"));
    });

    await t.test("audit rows never hold a PIN or a protected value", async () => {
      const rows = await auditActions();
      const actions = new Set(rows.map((row) => row.action));
      for (const action of [
        "privacy_reauth_failed",
        "privacy_reauth_succeeded",
        "privacy_unlocked",
        "privacy_locked",
        "privacy_auto_locked",
        "privacy_settings_changed",
        "privacy_settings_reset",
      ])
        assert.ok(actions.has(action), action);
      const text = JSON.stringify(rows);
      assert.ok(!/"pin"/.test(text), "no PIN key");
      for (const secret of ['"1234"', '"0000"', '"9999"', "أحمد المالك", "07700000001", "1111111111"])
        assert.ok(!text.includes(secret), secret);
    });

    // ─── Indirect disclosure (every request below is locked) ───────────────

    const later = (
      await pool.query<{ id: string }>(
        "INSERT INTO people(code, full_name, phone_primary, updated_at) VALUES('REMOVE-3', 'آدم المتأخر', '07700000003', now() + interval '1 hour') RETURNING id",
      )
    ).rows[0]!.id;

    await t.test("a search never matches a hidden field", async () => {
      const total = async (url: string) => (await json("GET", url))!.total as number;
      assert.equal(await total("/api/people/paged?q=" + encodeURIComponent("أحمد")), 0, "name");
      assert.equal(await total("/api/people/paged?q=07700000001"), 0, "phone");
      assert.equal(await total("/api/people/paged?q=1111111111"), 0, "national id");
      assert.equal(await total("/api/people/paged?q=REMOVE-1"), 1, "the code still finds the customer");
      assert.equal((await json("GET", "/api/people?q=" + encodeURIComponent("سارة")))!.length, 0, "the picker list too");

      assert.equal(await total("/api/properties/paged?q=" + encodeURIComponent("أحمد")), 0, "owner name");
      assert.equal(await total("/api/properties/paged?q=07700000001"), 0, "owner phone");
      assert.equal(await total("/api/properties/paged?q=0770-0000001"), 0, "owner phone digits");
      assert.equal(await total("/api/properties/paged?q=" + encodeURIComponent("الكرادة")), 0, "address details");
      assert.equal(await total("/api/properties/paged?q=" + encodeURIComponent("بيت")), 1, "a visible field still matches");
      assert.equal(await total("/api/rentals/paged?q=" + encodeURIComponent("أحمد")), 0, "rental owner");
      assert.equal(await total("/api/rentals/paged?q=" + encodeURIComponent("المنصور")), 0, "rental address");
      assert.equal(await total("/api/rentals/paged?q=REMOVE-R"), 1);
      const matching = await json("GET", "/api/dashboard/matching?q=07700000001");
      assert.ok(!JSON.stringify(matching).includes("07700000001"));

      // Unlocked, the same searches find them.
      await unlocked(async () => {
        assert.equal(await total("/api/people/paged?q=" + encodeURIComponent("أحمد")), 1);
        assert.equal(await total("/api/properties/paged?q=07700000001"), 1);
      });
    });

    await t.test("sorting by a hidden field falls back to the default order", async () => {
      const order = async (query: string) =>
        (await json("GET", `/api/people/paged?page_size=100&${query}`))!.items.map((row: Json) => row.id);
      const byName = await order("sort_by=full_name&sort_order=asc");
      const byDefault = await order("sort_order=asc");
      assert.deepEqual(byName, byDefault, "the name order is not revealed");
      assert.equal(byDefault.at(-1), Number(later), "the newest customer comes last by date");
      assert.deepEqual(await order("sort_by=phone_primary&sort_order=desc"), await order("sort_order=desc"));
      await unlocked(async () => {
        assert.notDeepEqual(await order("sort_by=full_name&sort_order=asc"), byDefault, "by name the order differs");
      });
    });

    await t.test("a filter on a hidden field is ignored", async () => {
      assert.equal((await json("GET", "/api/properties/paged?plot_number=NO-SUCH-PLOT"))!.total, 1);
    });

    await t.test("the duplicate check does not compare hidden phones or IDs", async () => {
      assert.deepEqual(await json("GET", "/api/people/duplicates?phone=07700000001&national_id=1111111111"), []);
      await unlocked(async () => {
        assert.equal((await json("GET", "/api/people/duplicates?phone=07700000001") as unknown as Json[]).length, 1);
      });
    });

    await t.test("saving a form shown with masks keeps the stored values", async () => {
      const shown = await json("GET", `/api/people/${person.id}`);
      assert.equal(shown!.full_name, MASK);
      await json("PUT", `/api/people/${person.id}`, { body: { ...shown, person_type: "company" } });
      const deal = await json("POST", "/api/deals", {
        body: {
          deal_type: "sale",
          property_id: ctx.property.id,
          client_person_id: ctx.people[1]!.id,
          agreed_price: "140000000",
          expected_commission: "2000000",
          notes: "ملاحظة سرية",
          title: "قديم",
        },
      });
      assert.equal(deal!.agreed_price, MASK, "the response to a create is masked too");
      const shownDeal = await json("GET", `/api/deals/${deal!.id}`);
      await json("PUT", `/api/deals/${deal!.id}`, { body: { ...shownDeal, title: "جديد" } });
      // A value typed over the mask replaces it.
      await json("PUT", `/api/people/${ctx.people[1]!.id}`, {
        body: { ...(await json("GET", `/api/people/${ctx.people[1]!.id}`)), phone_primary: "07800000009" },
      });

      const stored = (await pool.query("SELECT full_name, phone_primary, national_id, address, person_type FROM people WHERE id = $1", [person.id])).rows[0];
      assert.deepEqual(stored, {
        full_name: "أحمد المالك",
        phone_primary: "07700000001",
        national_id: "1111111111",
        address: "بغداد الكرادة",
        person_type: "company",
      });
      const storedDeal = (await pool.query("SELECT title, agreed_price, expected_commission, notes FROM deals WHERE id = $1", [deal!.id])).rows[0];
      assert.deepEqual(storedDeal, {
        title: "جديد",
        agreed_price: "140000000.00",
        expected_commission: "2000000.00",
        notes: "ملاحظة سرية",
      });
      assert.equal(
        (await pool.query("SELECT phone_primary, full_name FROM people WHERE id = $1", [ctx.people[1]!.id])).rows[0].phone_primary,
        "07800000009",
      );
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM people WHERE full_name = $1", [MASK])).rows[0].n, 0);
    });

    await t.test("contracts: masked terms survive a draft save, and the Word file is masked", async () => {
      const created = await json("POST", "/api/agreements", { body: { template_key: "sale" } });
      const id = created!.id;
      await json("PUT", `/api/agreements/${id}`, {
        body: {
          base_rev: created!.draft_rev,
          parties: [
            { role: "seller", person_id: person.id },
            { role: "buyer", person_id: ctx.people[1]!.id },
          ],
          property_id: ctx.property.id,
          terms: { ...created!.terms, contract_place: "بغداد", sale_price: 150_000_000, commission: 3_000_000 },
        },
      });
      const saved = await json("GET", `/api/agreements/${id}`);
      assert.equal(saved!.terms.sale_price, MASK);
      assert.equal(saved!.terms.commission, MASK);
      assert.ok(!JSON.stringify(saved).includes("أحمد المالك"));
      await json("PUT", `/api/agreements/${id}`, {
        body: { base_rev: saved!.draft_rev, terms: { ...saved!.terms, contract_place: "البصرة" } },
      });
      const terms = (await pool.query("SELECT terms FROM agreements WHERE id = $1", [id])).rows[0].terms;
      assert.equal(terms.sale_price, 150000000);
      assert.equal(terms.commission, 3000000);
      assert.equal(terms.contract_place, "البصرة");

      const docxXml = async () => {
        const file = await json("GET", `/api/agreements/${id}/docx`);
        const { default: yauzl } = await import("yauzl");
        const buffer = Buffer.from(file!.data, "base64");
        return new Promise<string>((resolve, reject) => {
          yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, zip) => {
            if (error || !zip) return reject(error);
            zip.on("entry", (entry) => {
              if (entry.fileName !== "word/document.xml") return zip.readEntry();
              zip.openReadStream(entry, (streamError, stream) => {
                if (streamError || !stream) return reject(streamError);
                const chunks: Buffer[] = [];
                stream.on("data", (chunk: Buffer) => chunks.push(chunk));
                stream.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
              });
            });
            zip.on("end", () => reject(new Error("no document.xml")));
            zip.readEntry();
          });
        });
      };
      const locked = await docxXml();
      for (const secret of ["أحمد المالك", "150,000,000", "07700000001", "1111111111"])
        assert.ok(!locked.includes(secret), `the Word file leaks ${secret}`);
      assert.ok(locked.includes(MASK));
      await unlocked(async () => {
        const open = await docxXml();
        assert.ok(open.includes("أحمد المالك"));
        assert.ok(open.includes("150,000,000"));
        assert.ok((await auditActions()).some((row) => row.action === "privacy_export" && row.new_value.kind === "docx"));
      });
    });

    await t.test("an export reported while locked is not a privacy event", async () => {
      const before = (await auditActions()).filter((row) => row.action === "privacy_export").length;
      assert.equal((await inject("POST", "/api/privacy/exports", { body: { kind: "pdf" } })).statusCode, 204);
      assert.equal((await auditActions()).filter((row) => row.action === "privacy_export").length, before);
      await unlocked(async () => {
        await inject("POST", "/api/privacy/exports", { body: { kind: "excel", target: "people" } });
      });
      assert.equal((await auditActions()).filter((row) => row.action === "privacy_export").length, before + 1);
    });

    await t.test("a direct request gets nothing the renderer would not", async () => {
      // No header switch, query flag or body field turns masking off.
      for (const url of [
        `/api/people/${person.id}?unmask=1&privacy=off`,
        `/api/people/${person.id}?media=x`,
      ])
        assert.equal((await json("GET", url))!.full_name, MASK);
      const unlockAsOther = await inject("POST", "/api/privacy/unlock", { token: staffToken, body: { pin: "1234" } });
      assert.equal(unlockAsOther.statusCode, 403, "another account's PIN does not help");
      const noToken = await inject("GET", "/api/privacy/settings", { token: null });
      assert.equal(noToken.statusCode, 401);
      const forged = await inject("PUT", "/api/privacy/settings", {
        token: staffToken,
        body: { pin: "5678", fields: {}, unlock_minutes: 5 },
      });
      assert.equal(forged.statusCode, 403);
    });

    await t.test("wrong PINs are throttled", async () => {
      const codes: number[] = [];
      for (let attempt = 0; attempt < 6; attempt += 1)
        codes.push((await inject("POST", "/api/privacy/unlock", { body: { pin: "0000" } })).statusCode);
      assert.deepEqual(codes, [400, 400, 400, 400, 400, 429]);
      assert.equal((await inject("POST", "/api/privacy/unlock", { body: { pin: "1234" } })).statusCode, 429, "the right PIN waits too");
    });
  } finally {
    await ctx.close();
    fs.rmSync(ctx.root, { recursive: true, force: true });
  }
});
