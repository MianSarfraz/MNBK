// @vitest-environment node
// Runs the real supabase/setup.sql in an embedded Postgres and checks the brief's eight scenarios.
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const SETUP = fs.readFileSync(path.resolve(__dirname, "../../supabase/setup.sql"), "utf8");
const U = "11111111-1111-1111-1111-111111111111";
const NINE = ["Awal", "Awal Barshi", "Special", "Awal Machine", "Doum", "Tirak", "9t Awal", "9t Doum", "9t Tirak"];
let db: PGlite;
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await q<T>(sql, params))[0]!;

async function freshDb() {
  const d = new PGlite();
  await d.exec(`create role authenticated; create role service_role; create role anon; create schema auth; create schema storage;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create table storage.buckets (id text primary key, name text, public boolean);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security; grant usage on schema public, auth, storage to authenticated;`);
  return d;
}
const type = (name: string) => one<{ id: string }>(`select id from qualities where kind='nakasi' and name_en=$1 and is_active`, [name]).then((r) => r.id);
const customer = (name: string) => one<{ id: string }>(`select id from parties where kind='customer' and name=$1`, [name]).then((r) => r.id);
const stock = (name: string) => one<{ opening: number; produced: number; sold: number; balance: number }>(`select opening, produced, sold, balance from finished_stock where name_en=$1`, [name]);
const account = (name: string) => one<{ purchases: number; payments: number; outstanding: number; bricks: number }>(`select purchases, payments, outstanding, bricks from customer_accounts where name=$1`, [name]);
async function sell(cust: string, brick: string, qty: number, rate: number, paid = 0) {
  const items = JSON.stringify([{ quality_id: await type(brick), quantity: qty, rate_per_1000: rate }]);
  return one<{ id: string }>(`select public.create_sale('2026-11-20', $1, 'TRL-1', 'Driver', 0, 0, null, $2::jsonb, $3, 'cash', $4) as id`, [await customer(cust), items, paid, U]).then((r) => r.id);
}

beforeAll(async () => {
  db = await freshDb();
  await db.exec(SETUP);
  await db.exec(`insert into auth.users values ('${U}','a@x','{"full_name":"Sarfraz"}');
    set role authenticated; select set_config('test.uid','${U}',false); select public.claim_owner_role();`);
}, 60_000);

describe("setup", () => {
  it("has exactly the nine stock brick types, in order", async () => {
    const rows = await q<{ name_en: string }>(`select name_en from qualities where kind='nakasi' and is_active order by sort_order`);
    expect(rows.map((r) => r.name_en)).toEqual(NINE);
    const stockRows = await q<{ name_en: string }>(`select name_en from finished_stock where is_active order by sort_order`);
    expect(stockRows.map((r) => r.name_en)).toEqual(NINE);
  });
  it("has the three roray sold by load, outside stock", async () => {
    const rows = await q<{ name_en: string; unit: string }>(`select name_en, unit from qualities where kind='sale' and is_active order by sort_order`);
    expect(rows).toEqual([{ name_en: "Trali Roray", unit: "load" }, { name_en: "Rehra Roray", unit: "load" }, { name_en: "Rehra 9T Roray", unit: "load" }]);
  });
  it("has the six starting customers, Nakad Bikri as cash", async () => {
    const rows = await q<{ name: string; is_cash: boolean }>(`select name, is_cash from parties where kind='customer' order by ref_no`);
    expect(rows.map((r) => r.name)).toEqual(["Imran urf polu", "Arshad Jamadar", "Rana Shani", "Dilshad saleman", "Shaukat Rehmani", "Cash Sale"]);
    expect(rows.find((r) => r.name === "Cash Sale")!.is_cash).toBe(true);
  });
});

describe("the eight scenarios", () => {
  it("1 — opening stock 50,000 Awal", async () => {
    await q(`insert into stock_adjustments (stock, quality_id, entry_date, delta, reason, is_opening) values ('finished', $1, '2026-11-01', 50000, 'Opening stock', true)`, [await type("Awal")]);
    expect(await stock("Awal")).toMatchObject({ opening: 50000, balance: 50000 });
  });
  it("2 — production of 20,000 Awal after firing → 70,000 available", async () => {
    await q(`insert into kiln_entries (stage, entry_date, quality_id, count, firing_ref) values ('nakasi', '2026-11-10', $1, 20000, 'Firing 1')`, [await type("Awal")]);
    const s = await stock("Awal");
    expect(s.opening + s.produced).toBe(70000);
    expect(s.balance).toBe(70000);
  });
  it("3 — sell 10,000 Awal to Imran → 60,000 left; on his account", async () => {
    await sell("Imran urf polu", "Awal", 10000, 18000);
    expect((await stock("Awal")).balance).toBe(60000);
    expect(await account("Imran urf polu")).toMatchObject({ bricks: 10000, purchases: 180000, outstanding: 180000 });
    const lines = await q(`select quantity::float8 as quantity, amount from sale_lines where customer_id=$1`, [await customer("Imran urf polu")]);
    expect(lines).toEqual([{ quantity: 10000, amount: 180000 }]);
  });
  it("4 — payment of 100,000 from Imran lowers what he owes by 100,000", async () => {
    await q(`insert into transactions (entry_date, party_id, kind, direction, amount, method, handler_user_id, category, reference, created_by)
             values ('2026-11-21', $1, 'sale_receipt', 'in', 100000, 'bank', $2, 'payment', 'TXN-778', $2)`, [await customer("Imran urf polu"), U]);
    expect(await account("Imran urf polu")).toMatchObject({ payments: 100000, outstanding: 80000 });
  });
  it("5 — Nakad Bikri 2,000 Doum: stock down 2,000; the amount the owner confirms as received is recorded", async () => {
    await q(`insert into stock_adjustments (stock, quality_id, entry_date, delta, reason, is_opening) values ('finished', $1, '2026-11-01', 10000, 'Opening stock', true)`, [await type("Doum")]);
    await sell("Cash Sale", "Doum", 2000, 15000, 30000); // owner confirmed "received in full"
    expect((await stock("Doum")).balance).toBe(8000);
    expect(await account("Cash Sale")).toMatchObject({ purchases: 30000, payments: 30000, outstanding: 0 });
  });
  it("6 — a new customer appears; duplicates are refused", async () => {
    await q(`insert into parties (kind, name, created_by) values ('customer', 'Haji Aslam', $1)`, [U]);
    expect((await account("Haji Aslam")).outstanding).toBe(0);
    await expect(q(`insert into parties (kind, name, created_by) values ('customer', ' haji aslam ', $1)`, [U])).rejects.toThrow(/unique|duplicate/i);
  });
  it("7 — each brick type keeps its own stock", async () => {
    const names = ["Awal Barshi", "Special", "Awal Machine", "Tirak", "9t Awal", "9t Doum", "9t Tirak"];
    for (const [i, n] of names.entries()) {
      await q(`insert into stock_adjustments (stock, quality_id, entry_date, delta, reason, is_opening) values ('finished', $1, '2026-11-01', $2, 'Opening stock', true)`, [await type(n), 10000 + i * 1000]);
      await sell("Rana Shani", n, 1000 + i * 100, 16000);
    }
    for (const [i, n] of names.entries()) expect((await stock(n)).balance).toBe(10000 + i * 1000 - (1000 + i * 100));
    expect((await stock("Awal")).balance).toBe(60000);
    expect((await stock("Doum")).balance).toBe(8000);
  });
  it("8 — editing a sale recalculates stock and the customer account; history is kept", async () => {
    const sid = await sell("Cash Sale", "Awal", 1000, 18000, 18000);
    const item = await one<{ id: string }>(`select id from sale_items where sale_id=$1`, [sid]);
    await q(`update sale_items set quantity = 3000 where id=$1`, [item.id]);
    expect((await stock("Awal")).balance).toBe(57000);
    // No hidden automatic receipt any more: the extra 36,000 shows as owed until the owner records it.
    expect(await account("Cash Sale")).toMatchObject({ purchases: 30000 + 54000, payments: 30000 + 18000, outstanding: 36000 });
    const audit = await one<{ n: number }>(`select count(*)::int n from audit_log where table_name='sale_items' and row_id=$1 and action='UPDATE'`, [item.id]);
    expect(audit.n).toBe(1);
    await q(`update transactions set deleted_at = now() where sale_id=$1`, [sid]);
    await q(`update sales set deleted_at = now() where id=$1`, [sid]);
    expect((await stock("Awal")).balance).toBe(60000);
    expect((await account("Cash Sale")).outstanding).toBe(0);
  });
  it("roray are sold by the load: amount = loads × rate, stock untouched", async () => {
    const roray = (n: string) => one<{ id: string }>(`select id from qualities where kind='sale' and name_en=$1`, [n]).then((r) => r.id);
    const before = await q(`select quality_id, balance from finished_stock order by quality_id`);
    await q(`insert into parties (kind, name, created_by) values ('customer', 'Roray Buyer', $1)`, [U]);
    const items = JSON.stringify([{ quality_id: await roray("Trali Roray"), quantity: 2, rate_per_1000: 6500 }, { quality_id: await type("Awal"), quantity: 1000, rate_per_1000: 18000 }]);
    const sid = (await one<{ id: string }>(`select public.create_sale('2026-11-21', $1, null, null, 0, 0, null, $2::jsonb, 0, 'cash', null) as id`, [await customer("Roray Buyer"), items])).id;
    expect(await one(`select gross, bricks, loads::float8 as loads from sale_totals where sale_id=$1`, [sid])).toEqual({ gross: 13000 + 18000, bricks: 1000, loads: 2 });
    expect(await account("Roray Buyer")).toMatchObject({ purchases: 31000, bricks: 1000, outstanding: 31000 });
    const line = await one(`select amount, unit from sale_lines where sale_id=$1 and unit='load'`, [sid]);
    expect(line).toEqual({ amount: 13000, unit: "load" });
    expect((await stock("Awal")).balance).toBe(59000);
    await q(`update sales set deleted_at=now() where id=$1`, [sid]);
    expect(await q(`select quality_id, balance from finished_stock order by quality_id`)).toEqual(before);
    const nk = JSON.stringify([{ quality_id: await roray("Rehra Roray"), quantity: 3, rate_per_1000: 1500 }]);
    // Nakad: 3 loads = 4,500, owner gives 500 discount and confirms 4,000 received.
    const nid = (await one<{ id: string }>(`select public.create_sale('2026-11-21', $1, null, null, 500, 0, null, $2::jsonb, 4000, 'cash', $3) as id`, [await customer("Cash Sale"), nk, U])).id;
    expect(await one(`select total from sale_totals where sale_id=$1`, [nid])).toEqual({ total: 4000 });
    expect(await q(`select amount from transactions where sale_id=$1 and deleted_at is null`, [nid])).toEqual([{ amount: 4000 }]);
    await q(`update transactions set deleted_at=now() where sale_id=$1`, [nid]);
    await q(`update sales set deleted_at=now() where id=$1`, [nid]);
  });
  it("roray can be sold in half loads; bricks must stay whole", async () => {
    const trali = (await one<{ id: string }>(`select id from qualities where kind='sale' and name_en='Trali Roray'`)).id;
    await q(`insert into parties (kind, name, created_by) values ('customer', 'Half Load Buyer', $1)`, [U]);
    const items = JSON.stringify([{ quality_id: trali, quantity: 0.5, rate_per_1000: 8001 }, { quality_id: trali, quantity: 1.5, rate_per_1000: 6500 }]);
    const sid = (await one<{ id: string }>(`select public.create_sale('2026-11-21', $1, null, null, 0, 0, null, $2::jsonb, 0, 'cash', null) as id`, [await customer("Half Load Buyer"), items])).id;
    const tot = await one<{ gross: number; loads: string }>(`select gross, loads::text from sale_totals where sale_id=$1`, [sid]);
    expect(tot).toEqual({ gross: 4001 + 9750, loads: "2.00" });
    expect(await q(`select amount from sale_lines where sale_id=$1 order by amount`, [sid])).toEqual([{ amount: 4001 }, { amount: 9750 }]);
    expect(await account("Half Load Buyer")).toMatchObject({ purchases: 13751, outstanding: 13751 });
    await expect(q(`insert into sale_items (sale_id, quality_id, quantity, rate_per_1000, created_by) values ($1, $2, 1000.5, 18000, $3)`, [sid, await type("Awal"), U])).rejects.toThrow(/whole number/);
    await q(`update sales set deleted_at=now() where id=$1`, [sid]);
  });
  it("a sale can be saved without a rate (filled in later); it shows Rs 0 until then", async () => {
    const sid = await sell("Rana Shani", "Awal", 500, 0);
    expect(await one(`select total, bricks from sale_totals where sale_id=$1`, [sid])).toEqual({ total: 0, bricks: 500 });
    await q(`update sale_items set rate_per_1000 = 18000 where sale_id=$1`, [sid]);
    expect(await one(`select total from sale_totals where sale_id=$1`, [sid])).toEqual({ total: 9000 });
    await q(`update sales set deleted_at=now() where id=$1`, [sid]);
  });
  it("a roray can't be made stock-tracked", async () => {
    await expect(q(`update qualities set kind='nakasi' where name_en='Trali Roray'`)).rejects.toThrow(/qualities_load_is_sale_only/);
  });
  it("brief's example: 10,000 Awal @18,000 + 5,000 Doum @15,000 = 255,000; paid 150,000 → owes 105,000", async () => {
    await q(`insert into parties (kind, name, created_by) values ('customer', 'Example Customer', $1)`, [U]);
    await sell("Example Customer", "Awal", 10000, 18000);
    await sell("Example Customer", "Doum", 5000, 15000);
    await q(`insert into transactions (entry_date, party_id, kind, direction, amount, method, handler_user_id, category, created_by)
             values ('2026-11-22', $1, 'sale_receipt', 'in', 150000, 'cash', $2, 'payment', $2)`, [await customer("Example Customer"), U]);
    expect(await account("Example Customer")).toMatchObject({ purchases: 255000, payments: 150000, outstanding: 105000 });
  });
  it("overpayment shows as advance (negative outstanding), not an error", async () => {
    await q(`insert into transactions (entry_date, party_id, kind, direction, amount, method, handler_user_id, category, created_by)
             values ('2026-11-23', $1, 'sale_receipt', 'in', 120000, 'cash', $2, 'payment', $2)`, [await customer("Example Customer"), U]);
    expect((await account("Example Customer")).outstanding).toBe(-15000);
  });
  it("Nakad Bikri cannot be removed or switched off", async () => {
    await expect(q(`update parties set is_active=false where name='Cash Sale'`)).rejects.toThrow(/permanent/);
    await expect(q(`update parties set deleted_at=now() where name='Cash Sale'`)).rejects.toThrow(/permanent/);
  });
});

describe("setup.sql is safe to re-run", () => {
  it("running it again keeps all data and adds nothing twice", async () => {
    const before = await one(`select (select count(*) from qualities)::int q, (select count(*) from parties)::int p, (select sum(balance) from finished_stock)::int s`);
    await db.exec(`reset role`);
    await db.exec(SETUP);
    await db.exec(`set role authenticated`);
    const after = await one(`select (select count(*) from qualities)::int q, (select count(*) from parties)::int p, (select sum(balance) from finished_stock)::int s`);
    expect(after).toEqual(before);
  }, 60_000);
});

describe("brick types are owner-editable", () => {
  it("a brick type an owner adds shows in stock and stays on after setup.sql is re-run", async () => {
    await q(`insert into qualities (name_en, name_ur, kind, category, sort_order, created_by) values ('Pakki', 'Pakki', 'nakasi', 'special', 10, $1)`, [U]);
    await q(`insert into stock_adjustments (stock, quality_id, entry_date, delta, reason, is_opening) values ('finished', $1, '2026-11-01', 3000, 'Opening stock', true)`, [await type("Pakki")]);
    await db.exec(`reset role`);
    await db.exec(SETUP);
    await db.exec(`set role authenticated`);
    expect(await stock("Pakki")).toMatchObject({ opening: 3000, balance: 3000 });
    const active = await q<{ name_en: string }>(`select name_en from qualities where kind='nakasi' and is_active order by sort_order`);
    expect(active.map((r) => r.name_en)).toEqual([...NINE, "Pakki"]);
  }, 60_000);
  it("refuses a second brick type with the same name", async () => {
    await expect(q(`insert into qualities (name_en, name_ur, kind, created_by) values (' pakki ', 'x', 'nakasi', $1)`, [U])).rejects.toThrow(/qualities_unique_name/);
  });
});

describe("upgrading a project that ran the older setup (migrations up to 0006)", () => {
  it("keeps old sales: a sale of the old 'Awal' sale-quality still counts against Awal stock", async () => {
    const old = await freshDb();
    const dir = path.resolve(__dirname, "../../drizzle/migrations");
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql") && f < "0007").sort()) await old.exec(fs.readFileSync(path.join(dir, f), "utf8"));
    await old.exec(`insert into auth.users values ('${U}','a@x','{}'); set role authenticated; select set_config('test.uid','${U}',false); select public.claim_owner_role();`);
    const c = (await old.query<{ id: string }>(`insert into parties (kind, name, created_by) values ('customer', 'Old Customer', '${U}') returning id`)).rows[0]!.id;
    const saleAwal = (await old.query<{ id: string }>(`select id from qualities where kind='sale' and name_en='Awal'`)).rows[0]!.id;
    await old.query(`select public.create_sale('2026-11-15', $1, null, null, 0, 0, null, $2::jsonb, 0, 'cash', null)`, [c, JSON.stringify([{ quality_id: saleAwal, quantity: 4000, rate_per_1000: 18000 }])]);
    const old9t = (await old.query<{ id: string }>(`select id from qualities where kind='sale' and name_en='9T Awal'`)).rows[0]!.id;
    const oldBrshi = (await old.query<{ id: string }>(`select id from qualities where kind='sale' and name_en='Awal Brshi'`)).rows[0]!.id;
    await old.query(`select public.create_sale('2026-11-15', $1, null, null, 0, 0, null, $2::jsonb, 0, 'cash', null)`, [c, JSON.stringify([{ quality_id: old9t, quantity: 500, rate_per_1000: 10000 }, { quality_id: oldBrshi, quantity: 200, rate_per_1000: 10000 }])]);
    await old.exec(`reset role`);
    await old.exec(SETUP);
    await old.exec(`set role authenticated`);
    const s = (await old.query<{ sold: number; balance: number }>(`select sold, balance from finished_stock where name_en='Awal'`)).rows[0]!;
    expect(s).toEqual({ sold: 4000, balance: -4000 });
    const types = (await old.query<{ n: number }>(`select count(*)::int n from qualities where kind='nakasi' and is_active`)).rows[0]!.n;
    expect(types).toBe(9);
    const sold = (await old.query<{ name_en: string; sold: number }>(`select name_en, sold from finished_stock where name_en in ('9t Awal', 'Awal Barshi') order by name_en`)).rows;
    expect(sold).toEqual([{ name_en: "9t Awal", sold: 500 }, { name_en: "Awal Barshi", sold: 200 }]);
    const acct = (await old.query<{ outstanding: number }>(`select outstanding from customer_accounts where name='Old Customer'`)).rows[0]!;
    expect(acct.outstanding).toBe(72000 + 7000);
  }, 60_000);

  it("turns types an owner added as 'sale' (missing from stock) into brick types, and keeps them on", async () => {
    const old = await freshDb();
    const dir = path.resolve(__dirname, "../../drizzle/migrations");
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql") && f < "0008").sort()) await old.exec(fs.readFileSync(path.join(dir, f), "utf8"));
    await old.exec(`insert into auth.users values ('${U}','a@x','{}'); set role authenticated; select set_config('test.uid','${U}',false); select public.claim_owner_role();`);
    await old.exec(`insert into qualities (name_en, name_ur, kind, sort_order, created_by) values ('Khingar', 'Khingar', 'sale', 100, '${U}'), ('Doum', 'Doum', 'sale', 100, '${U}');
      insert into qualities (name_en, name_ur, kind, sort_order, created_by, is_active) values ('Pakki', 'Pakki', 'nakasi', 100, '${U}', false);`);
    await old.exec(`reset role`);
    await old.exec(SETUP);
    await old.exec(SETUP);
    const rows = (await old.query<{ name_en: string }>(`select name_en from finished_stock where is_active order by sort_order`)).rows.map((r) => r.name_en);
    expect(rows).toEqual([...NINE, "Pakki", "Khingar"]);
    const doum = (await old.query<{ linked: boolean }>(`select stock_quality_id is not null linked from qualities where kind='sale' and name_en='Doum' and created_by='${U}'`)).rows[0]!;
    expect(doum.linked).toBe(true);
    // A type switched off after the repair stays off on later re-runs.
    await old.exec(`update qualities set is_active=false where name_en='Khingar'`);
    await old.exec(SETUP);
    expect((await old.query<{ a: boolean }>(`select is_active a from qualities where name_en='Khingar'`)).rows[0]!.a).toBe(false);
  }, 60_000);
});

describe("rehra and the kacha store", () => {
  const rehra = async () => {
    const r = await q<{ id: string }>(`select id from parties where kind='rehra' and name='Rafiq'`);
    if (r[0]) return r[0].id;
    return (await one<{ id: string }>(`insert into parties (kind, name, created_by) values ('rehra', 'Rafiq', $1) returning id`, [U])).id;
  };
  const patheer = async () => {
    const r = await q<{ id: string }>(`select id from parties where kind='patheer' and name='Akram'`);
    if (r[0]) return r[0].id;
    return (await one<{ id: string }>(`insert into parties (kind, name, created_by) values ('patheer', 'Akram', $1) returning id`, [U])).id;
  };
  const store = (t: string) => one<{ from_patheer: number; outsourced: number; opening: number; used: number; balance: number }>(
    `select from_patheer, outsourced, opening, used, balance from raw_store_stock where raw_type=$1`, [t]);

  it("starts empty for both bricks and 9t tiles", async () => {
    expect(await store("brick")).toMatchObject({ balance: 0 });
    expect(await store("9t")).toMatchObject({ balance: 0 });
  });
  it("stacks bricks from a patheer and an outsource supplier (count only), and rehra loads from it", async () => {
    await q(`insert into raw_store (entry_date, raw_type, source, patheer_id, count) values ('2026-11-20', 'brick', 'patheer', $1, 30000)`, [await patheer()]);
    await q(`insert into raw_store (entry_date, raw_type, source, supplier, count) values ('2026-11-20', 'brick', 'outsource', 'Haji Bhatta', 20000), ('2026-11-20', '9t', 'outsource', 'Haji Bhatta', 5000)`);
    await q(`insert into kiln_entries (stage, party_id, entry_date, count, raw_type, from_store) values ('rehra', $1, '2026-11-21', 12000, 'brick', true), ('rehra', $1, '2026-11-21', 2000, '9t', true)`, [await rehra()]);
    expect(await store("brick")).toEqual({ from_patheer: 30000, outsourced: 20000, opening: 0, used: 12000, balance: 38000 });
    expect(await store("9t")).toMatchObject({ outsourced: 5000, used: 2000, balance: 3000 });
  });
  it("outsource needs a supplier name; only corrections can be negative", async () => {
    await expect(q(`insert into raw_store (entry_date, source, count) values ('2026-11-20', 'outsource', 100)`)).rejects.toThrow();
    await expect(q(`insert into raw_store (entry_date, source, count) values ('2026-11-20', 'opening', -100)`)).rejects.toThrow();
    await q(`insert into raw_store (entry_date, source, count, notes) values ('2026-11-22', 'adjust', -1000, 'rain damage')`);
    expect((await store("brick")).balance).toBe(37000);
  });
  it("a load from the store can't also name a patheer; rehra still earns for it", async () => {
    await expect(q(`insert into kiln_entries (stage, party_id, entry_date, count, from_store, source_party_id) values ('rehra', $1, '2026-11-21', 10, true, $2)`, [await rehra(), await patheer()])).rejects.toThrow(/kiln_entries_store_source/);
    await q(`insert into party_rates (party_id, kind, rate_per_1000, effective_from, created_by) values ($1, 'earning', 300, '2026-07-01', $2)`, [await rehra(), U]);
    expect(await one(`select earnings from party_earnings where party_id=$1`, [await rehra()])).toEqual({ earnings: (14000 * 300) / 1000 });
  });
  it("total kacha at the yard counts outsource as new bricks, patheer→store as a move", async () => {
    const r = await one<{ external: number; stored: number }>(`select external, stored from raw_stock`);
    expect(r).toEqual({ external: 25000 - 1000, stored: 37000 + 3000 });
  });
});

describe("gairs: start, auto-mark, close, check", () => {
  const rehraId = async () => (await one<{ id: string }>(`select id from parties where kind='rehra' and name='Rafiq'`)).id;
  const check = (n: number) => one(`select loaded_bricks, loaded_9t, loaded_from_store, produced_bricks, produced_9t, diff_bricks, diff_9t from gair_check where number=$1`, [n]);
  it("entries made while a gair is open are marked with it; store bricks count only when loaded", async () => {
    const storeBefore = (await one<{ balance: number }>(`select balance from raw_store_stock where raw_type='brick'`)).balance;
    const g7 = (await one<{ id: string }>(`insert into gairs (number, started_on) values (7, '2026-11-24') returning id`)).id;
    await q(`insert into raw_store (entry_date, raw_type, source, supplier, count) values ('2026-11-24', 'brick', 'outsource', 'Haji Bhatta', 50000)`);
    await q(`insert into kiln_entries (stage, party_id, entry_date, count, raw_type, from_store) values
      ('rehra', $1, '2026-11-24', 60000, 'brick', false), ('rehra', $1, '2026-11-24', 20000, 'brick', true), ('rehra', $1, '2026-11-25', 8000, '9t', false)`, [await rehraId()]);
    await q(`insert into kiln_entries (stage, entry_date, quality_id, count) values ('nakasi', '2026-12-01', $1, 50000), ('nakasi', '2026-12-01', $2, 29000), ('nakasi', '2026-12-01', $3, 8000)`,
      [await type("Awal"), await type("Doum"), await type("9t Awal")]);
    const marked = await q<{ gair_id: string; firing_ref: string }>(`select gair_id, firing_ref from kiln_entries where entry_date >= '2026-11-24' and deleted_at is null`);
    expect(marked.every((m) => m.gair_id === g7 && m.firing_ref === "Gair 7")).toBe(true);
    expect(await check(7)).toEqual({ loaded_bricks: 80000, loaded_9t: 8000, loaded_from_store: 20000, produced_bricks: 79000, produced_9t: 8000, diff_bricks: 1000, diff_9t: 0 });
    expect((await one<{ balance: number }>(`select balance from raw_store_stock where raw_type='brick'`)).balance).toBe(storeBefore + 50000 - 20000);
  });
  it("with two gairs open, rehra goes to the newest and nakasi to the oldest; closing stops auto-marking", async () => {
    await q(`insert into gairs (number, started_on) values (8, '2026-12-02')`);
    await q(`insert into kiln_entries (stage, party_id, entry_date, count, raw_type) values ('rehra', $1, '2026-12-03', 1000, 'brick')`, [await rehraId()]);
    await q(`insert into kiln_entries (stage, entry_date, quality_id, count) values ('nakasi', '2026-12-03', $1, 500)`, [await type("Awal")]);
    expect(await one(`select firing_ref from kiln_entries where stage='rehra' and entry_date='2026-12-03'`)).toEqual({ firing_ref: "Gair 8" });
    expect(await one(`select firing_ref from kiln_entries where stage='nakasi' and entry_date='2026-12-03'`)).toEqual({ firing_ref: "Gair 7" });
    await q(`update gairs set closed_on='2026-12-03' where number=7`);
    await q(`insert into kiln_entries (stage, entry_date, quality_id, count) values ('nakasi', '2026-12-04', $1, 300)`, [await type("Awal")]);
    expect(await one(`select firing_ref from kiln_entries where stage='nakasi' and entry_date='2026-12-04'`)).toEqual({ firing_ref: "Gair 8" });
    await q(`update gairs set closed_on='2026-12-05' where number=8`);
    await q(`insert into kiln_entries (stage, entry_date, quality_id, count) values ('nakasi', '2026-12-06', $1, 100)`, [await type("Awal")]);
    expect(await one(`select gair_id, firing_ref from kiln_entries where entry_date='2026-12-06'`)).toEqual({ gair_id: null, firing_ref: null });
  });
  it("moving an entry to another gair, or renaming a gair, keeps the name in step", async () => {
    const id = (await one<{ id: string }>(`select id from kiln_entries where entry_date='2026-12-06'`)).id;
    const g8 = (await one<{ id: string }>(`select id from gairs where number=8`)).id;
    await q(`update kiln_entries set gair_id=$1 where id=$2`, [g8, id]);
    await q(`update gairs set label='Gair 8 (winter)' where id=$1`, [g8]);
    expect(await one(`select firing_ref from kiln_entries where id=$1`, [id])).toEqual({ firing_ref: "Gair 8 (winter)" });
    await expect(q(`insert into gairs (number, started_on) values (8, '2026-12-10')`)).rejects.toThrow(/gairs_number_unique/);
  });
});

describe("upgrade: gair names typed before become gairs", () => {
  it("creates a gair per typed name, links the entries, keeps only the latest open", async () => {
    const old = await freshDb();
    const dir = path.resolve(__dirname, "../../drizzle/migrations");
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql") && f < "0012").sort()) await old.exec(fs.readFileSync(path.join(dir, f), "utf8"));
    await old.exec(`insert into auth.users values ('${U}','a@x','{}'); set role authenticated; select set_config('test.uid','${U}',false); select public.claim_owner_role();`);
    const awal = (await old.query<{ id: string }>(`select id from qualities where kind='nakasi' and name_en='Awal'`)).rows[0]!.id;
    await old.query(`insert into kiln_entries (stage, entry_date, quality_id, count, firing_ref) values ('nakasi', '2026-10-01', $1, 100, 'Gair 3'), ('nakasi', '2026-10-20', $1, 200, 'gair 3'), ('nakasi', '2026-11-05', $1, 300, 'Gair 4')`, [awal]);
    await old.exec(`reset role`);
    await old.exec(SETUP);
    const gairs = (await old.query(`select number, started_on::text s, closed_on::text c from gairs order by number`)).rows;
    expect(gairs).toEqual([{ number: 3, s: "2026-10-01", c: "2026-10-20" }, { number: 4, s: "2026-11-05", c: null }]);
    const unlinked = (await old.query<{ n: number }>(`select count(*)::int n from kiln_entries where gair_id is null`)).rows[0]!.n;
    expect(unlinked).toBe(0);
  }, 60_000);
});

describe("starting a gair adds entries already made in its dates", () => {
  it("loads entered before pressing Start (on or after the start date) join the gair; earlier ones don't", async () => {
    await q(`update gairs set closed_on = coalesce(closed_on, started_on)`); // nothing open
    const rehra = (await one<{ id: string }>(`select id from parties where kind='rehra' and name='Rafiq'`)).id;
    await q(`insert into kiln_entries (stage, party_id, entry_date, count, raw_type) values
      ('rehra', $1, '2027-01-09', 111, 'brick'), ('rehra', $1, '2027-01-10', 2000, 'brick'), ('rehra', $1, '2027-01-11', 3000, '9t')`, [rehra]);
    await q(`insert into kiln_entries (stage, entry_date, quality_id, count) values ('nakasi', '2027-01-11', $1, 700)`, [await type("Awal")]);
    expect((await one<{ n: number }>(`select count(*)::int n from kiln_entries where entry_date >= '2027-01-09' and gair_id is null`)).n).toBe(4);
    await q(`insert into gairs (number, started_on) values (20, '2027-01-10')`);
    expect(await one(`select loaded_bricks, loaded_9t, produced_bricks from gair_check where number=20`)).toEqual({ loaded_bricks: 2000, loaded_9t: 3000, produced_bricks: 700 });
    expect(await one(`select gair_id from kiln_entries where entry_date='2027-01-09'`)).toEqual({ gair_id: null });
    // Moving the start back a day pulls that load in too.
    await q(`update gairs set started_on='2027-01-09' where number=20`);
    expect(await one(`select loaded_bricks from gair_check where number=20`)).toEqual({ loaded_bricks: 2111 });
  });
});

describe("fuel khatta: coal, wood, boora from agents", () => {
  it("purchases add to what we owe the agent, payments reduce it; each material is totalled", async () => {
    const agent = (await one<{ id: string }>(`insert into parties (kind, name, opening_balance, created_by) values ('vendor', 'Haji Coal Agent', 50000, $1) returning id`, [U])).id;
    await q(`insert into purchases (entry_date, supplier_id, material, truck_no, quantity, unit, rate, amount) values
      ('2026-11-20', $1, 'coal', 'LES-1234', 32.5, 'ton', 28000, 910000),
      ('2026-11-22', $1, 'coal', 'LES-9876', 30, 'ton', 28000, 840000),
      ('2026-11-23', $1, 'wood', null, 200, 'mann', 900, 180000),
      ('2026-11-24', $1, 'boora', null, 3, 'trolley', 15000, 45000)`, [agent]);
    await q(`insert into transactions (entry_date, party_id, kind, direction, amount, method, handler_user_id, category, created_by)
             values ('2026-11-25', $1, 'expense', 'out', 1000000, 'bank', $2, 'fuel_payment', $2)`, [agent, U]);
    expect(await one(`select opening, purchases, coal, wood, boora, coal_trucks, payments, balance from supplier_accounts where party_id=$1`, [agent])).toEqual(
      { opening: 50000, purchases: 1975000, coal: 1750000, wood: 180000, boora: 45000, coal_trucks: 2, payments: 1000000, balance: 1025000 });
    // Voiding a purchase takes it off the tab.
    await q(`update purchases set deleted_at=now() where material='boora' and supplier_id=$1`, [agent]);
    expect((await one<{ balance: number }>(`select balance from supplier_accounts where party_id=$1`, [agent])).balance).toBe(980000);
  });
  it("only agents (vendors) can sell to us", async () => {
    await expect(q(`insert into purchases (entry_date, supplier_id, amount) values ('2026-11-20', $1, 100)`, [await customer("Rana Shani")])).rejects.toThrow(/agent/);
  });
});

describe("deleting things that had no delete", () => {
  it("deleting a customer removes them, their sales and payments; stock comes back", async () => {
    const c = (await one<{ id: string }>(`insert into parties (kind, name, created_by) values ('customer', 'Delete Me', $1) returning id`, [U])).id;
    const before = (await stock("Tirak")).balance;
    await sell("Delete Me", "Tirak", 1000, 15000, 5000);
    expect((await stock("Tirak")).balance).toBe(before - 1000);
    await q(`select public.delete_party($1)`, [c]);
    expect((await stock("Tirak")).balance).toBe(before);
    expect(await q(`select 1 from customer_accounts where party_id=$1`, [c])).toHaveLength(0);
    expect(await q(`select 1 from transactions where party_id=$1 and deleted_at is null`, [c])).toHaveLength(0);
    // The name is free again.
    await q(`insert into parties (kind, name, created_by) values ('customer', 'Delete Me', $1)`, [U]);
  });
  it("deleting an agent takes their purchases off the fuel khatta", async () => {
    const a = (await one<{ id: string }>(`insert into parties (kind, name, created_by) values ('vendor', 'Gone Agent', $1) returning id`, [U])).id;
    await q(`insert into purchases (entry_date, supplier_id, amount) values ('2026-11-20', $1, 5000)`, [a]);
    await q(`select public.delete_party($1)`, [a]);
    expect(await q(`select 1 from purchases where supplier_id=$1 and deleted_at is null`, [a])).toHaveLength(0);
    expect(await q(`select 1 from supplier_accounts where party_id=$1`, [a])).toHaveLength(0);
  });
  it("Nakad Bikri still can't be deleted", async () => {
    await expect(q(`select public.delete_party($1)`, [await customer("Cash Sale")])).rejects.toThrow(/permanent/);
  });
  it("a used brick type can't be deleted; an unused one can", async () => {
    await expect(q(`select public.delete_quality($1)`, [await type("Awal")])).rejects.toThrow(/switch it off/);
    const n = (await one<{ id: string }>(`insert into qualities (name_en, name_ur, kind, category, sort_order, created_by) values ('Typo Type', 'Typo Type', 'nakasi', 'normal', 99, $1) returning id`, [U])).id;
    await q(`select public.delete_quality($1)`, [n]);
    expect(await q(`select 1 from finished_stock where quality_id=$1`, [n])).toHaveLength(0);
  });
  it("a season with entries can't be deleted; an empty one can", async () => {
    const used = (await one<{ id: string }>(`select season_id as id from sales where deleted_at is null limit 1`)).id;
    await expect(q(`select public.delete_season($1)`, [used])).rejects.toThrow(/has entries/);
    const s = (await one<{ id: string }>(`insert into seasons (name, start_date, end_date, created_by) values ('Empty', '2031-01-01', '2031-06-30', $1) returning id`, [U])).id;
    await q(`select public.delete_season($1)`, [s]);
    expect((await one<{ deleted_at: string | null }>(`select deleted_at from seasons where id=$1`, [s])).deleted_at).not.toBeNull();
  });
  it("deleting a gair leaves its entries unassigned", async () => {
    const g = (await one<{ id: string }>(`select id from gairs where deleted_at is null order by number desc limit 1`)).id;
    await q(`select public.delete_gair($1)`, [g]);
    expect(await q(`select 1 from kiln_entries where gair_id=$1 and deleted_at is null`, [g])).toHaveLength(0);
    expect(await q(`select 1 from gair_check where gair_id=$1`, [g])).toHaveLength(0);
  });
  it("an expense category in use can't be deleted; an unused one can", async () => {
    const used = (await one<{ id: string }>(`select id from expense_categories where deleted_at is null limit 1`)).id;
    await q(`insert into transactions (entry_date, kind, direction, amount, method, handler_user_id, expense_category_id, created_by) values ('2026-11-20', 'expense', 'out', 100, 'cash', $1, $2, $1)`, [U, used]);
    await expect(q(`select public.delete_expense_category($1)`, [used])).rejects.toThrow(/change them/);
    const c = (await one<{ id: string }>(`insert into expense_categories (name_en, name_ur, created_by) values ('Typo cat', 'Typo cat', $1) returning id`, [U])).id;
    await q(`select public.delete_expense_category($1)`, [c]);
  });
});

describe("vendors: truck fare and bricks sold to them", () => {
  const vendor = () => one<{ id: string }>(`select id from parties where kind='vendor' and name='Fare Agent'`).then((r) => r.id);
  const acct = async () => one(`select purchases, fare_on_bill, fare_by_us, bricks_sold, payments, balance from supplier_accounts where party_id=$1`, [await vendor()]);
  it("fare on the agent's bill adds to what we owe; fare we pay ourselves is one money-book row instead", async () => {
    await q(`insert into parties (kind, name, created_by) values ('vendor', 'Fare Agent', $1)`, [U]);
    await q(`insert into purchases (entry_date, supplier_id, material, truck_no, quantity, unit, rate, amount, fare, fare_by) values
      ('2026-11-26', $1, 'coal', 'TRK-1', 30, 'ton', 28000, 840000, 25000, 'agent'),
      ('2026-11-27', $1, 'coal', 'TRK-2', 30, 'ton', 28000, 840000, 22000, 'us')`, [await vendor()]);
    expect(await acct()).toMatchObject({ purchases: 1680000, fare_on_bill: 25000, fare_by_us: 22000, balance: 1705000 });
    const fare = await q<{ amount: number; party_id: string | null; category: string }>(`select t.amount, t.party_id, t.category from transactions t join purchases p on p.id = t.purchase_id where p.truck_no='TRK-2' and t.deleted_at is null`);
    expect(fare).toEqual([{ amount: 22000, party_id: null, category: "truck_fare" }]);
    // Editing the fare updates that row; switching it to the agent's bill removes the row and moves it onto the tab.
    await q(`update purchases set fare = 23000 where truck_no='TRK-2'`);
    expect((await one<{ amount: number }>(`select t.amount from transactions t join purchases p on p.id=t.purchase_id where p.truck_no='TRK-2' and t.deleted_at is null`)).amount).toBe(23000);
    await q(`update purchases set fare_by = 'agent' where truck_no='TRK-2'`);
    expect((await one<{ n: number }>(`select count(*)::int n from transactions t join purchases p on p.id=t.purchase_id where p.truck_no='TRK-2' and t.deleted_at is null`)).n).toBe(0);
    expect(await acct()).toMatchObject({ fare_on_bill: 48000, fare_by_us: 0, balance: 1728000 });
  });
  it("bricks sold to a vendor come off what we owe them (stock goes down too)", async () => {
    const before = (await stock("Awal")).balance;
    const items = JSON.stringify([{ quality_id: await type("Awal"), quantity: 10000, rate_per_1000: 18000 }]);
    await q(`select public.create_sale('2026-11-28', $1, null, null, 0, 0, 'set off against coal', $2::jsonb, 0, 'cash', null)`, [await vendor(), items]);
    expect(await acct()).toMatchObject({ bricks_sold: 180000, balance: 1728000 - 180000 });
    expect((await stock("Awal")).balance).toBe(before - 10000);
  });
});

describe("cash sale: renamed from Nakad Bikri, with the buyer's name", () => {
  it("is called Cash Sale, and re-running setup.sql never brings back a second Nakad Bikri", async () => {
    await db.exec(`reset role`);
    await db.exec(SETUP);
    await db.exec(`set role authenticated`);
    const cash = await q<{ name: string }>(`select name from parties where is_cash and deleted_at is null`);
    expect(cash).toEqual([{ name: "Cash Sale" }]);
    expect((await one<{ n: number }>(`select count(*)::int n from parties where lower(name) = 'nakad bikri' and deleted_at is null`)).n).toBe(0);
  }, 60_000);
  it("a cash sale can carry the buyer's name (shown in the sales register lines)", async () => {
    const items = JSON.stringify([{ quality_id: await type("Awal"), quantity: 500, rate_per_1000: 18000 }]);
    const sid = (await one<{ id: string }>(`select public.create_sale('2026-11-29', $1, null, null, 0, 0, null, $2::jsonb, 9000, 'cash', $3) as id`, [await customer("Cash Sale"), items, U])).id;
    await q(`update sales set buyer_name = 'Ali' where id = $1`, [sid]);
    expect(await one(`select buyer_name from sale_lines where sale_id = $1`, [sid])).toEqual({ buyer_name: "Ali" });
    await q(`update sales set deleted_at = now() where id = $1`, [sid]);
  });
});

describe("customer-specific rates", () => {
  it("upgrading: each customer's list starts from their most recent rate per type; no sale is changed", async () => {
    const old = await freshDb();
    const dir = path.resolve(__dirname, "../../drizzle/migrations");
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql") && f < "0018").sort()) await old.exec(fs.readFileSync(path.join(dir, f), "utf8"));
    await old.exec(`insert into auth.users values ('${U}','a@x','{}'); set role authenticated; select set_config('test.uid','${U}',false); select public.claim_owner_role();`);
    const c = (await old.query<{ id: string }>(`select id from parties where kind='customer' and name='Rana Shani'`)).rows[0]!.id;
    const awal = (await old.query<{ id: string }>(`select id from qualities where kind='nakasi' and name_en='Awal' and is_active`)).rows[0]!.id;
    const sale = (date: string, rate: number) => old.query(`select public.create_sale($1::date, $2, null, null, 0, 0, null, $3::jsonb, 0, 'cash', null)`,
      [date, c, JSON.stringify([{ quality_id: awal, quantity: 1000, rate_per_1000: rate }])]);
    await sale("2026-11-01", 17000);
    await sale("2026-11-20", 18500); // most recent
    await sale("2026-11-10", 17500);
    const before = (await old.query(`select id, quantity::float8 as quantity, rate_per_1000 from sale_items order by id`)).rows;
    await old.exec(`reset role`);
    await old.exec(SETUP);
    await old.exec(SETUP); // re-running doesn't redo or duplicate it
    const rates = (await old.query<{ rate: number }>(`select rate from customer_rates where party_id = $1 and quality_id = $2`, [c, awal])).rows;
    expect(rates.map((r) => Number(r.rate))).toEqual([18500]);
    expect((await old.query(`select id, quantity::float8 as quantity, rate_per_1000 from sale_items order by id`)).rows).toEqual(before);
  }, 60_000);
  it("one rate per customer per type: saving again updates it, and the change is in the audit log", async () => {
    const rana = await customer("Rana Shani");
    const awal = await type("Awal");
    await q(`insert into customer_rates (party_id, quality_id, rate) values ($1, $2, 17500)
             on conflict (party_id, quality_id) do update set rate = excluded.rate`, [rana, awal]);
    await q(`insert into customer_rates (party_id, quality_id, rate) values ($1, $2, 17800)
             on conflict (party_id, quality_id) do update set rate = excluded.rate`, [rana, awal]);
    const rows = await q<{ rate: number }>(`select rate from customer_rates where party_id = $1 and quality_id = $2`, [rana, awal]);
    expect(rows.map((x) => Number(x.rate))).toEqual([17800]);
    const audit = await one<{ n: number }>(`select count(*)::int n from audit_log where table_name = 'customer_rates' and new_values ->> 'party_id' = $1`, [rana]);
    expect(audit.n).toBeGreaterThanOrEqual(2);
    await expect(q(`update customer_rates set rate = 0 where party_id = $1`, [rana])).rejects.toThrow();
  });
});
