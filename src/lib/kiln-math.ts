// Pure integer math for the kiln khattas. Bricks = whole numbers, money = whole rupees.
// Never use floats for stored amounts; every division is integer with half-up rounding.

export type Rate = { rate_per_1000: number; effective_from: string; kind: "earning" | "kharcha" };

/** amount = count × ratePer1000 / 1000, rounded half-up to whole rupees. */
export function amountFor(count: number, ratePer1000: number): number {
  if (!Number.isInteger(count) || !Number.isInteger(ratePer1000)) {
    throw new Error("count and rate must be integers");
  }
  if (count < 0 || ratePer1000 < 0) throw new Error("negative values not allowed");
  return Math.floor((count * ratePer1000 + 500) / 1000);
}

/** The rate in force on a date (latest effective_from <= date), or null. */
export function rateOn(rates: Rate[], kind: Rate["kind"], date: string): number | null {
  let best: Rate | null = null;
  for (const r of rates) {
    if (r.kind !== kind || r.effective_from > date) continue;
    if (!best || r.effective_from > best.effective_from) best = r;
  }
  return best ? best.rate_per_1000 : null;
}

export type DayEntry = { entry_date: string; estimated_count: number; confirmed_count: number | null };

/** Earnings use CONFIRMED counts only, each entry at the rate effective on its date. */
export function earningsFor(entries: DayEntry[], rates: Rate[]): number {
  let total = 0;
  for (const e of entries) {
    if (e.confirmed_count == null) continue;
    const r = rateOn(rates, "earning", e.entry_date);
    if (r == null) continue;
    total += amountFor(e.confirmed_count, r);
  }
  return total;
}

/** Suggested weekly kharcha from ESTIMATED counts at the kharcha rate. */
export function suggestedKharcha(entries: DayEntry[], rates: Rate[]): number {
  let total = 0;
  for (const e of entries) {
    const r = rateOn(rates, "kharcha", e.entry_date);
    if (r == null) continue;
    total += amountFor(e.estimated_count, r);
  }
  return total;
}

export type Settlement = {
  opening: number;
  earnings: number;
  kharcha: number;
  paidByUs: number;
  paidByThem: number;
  deductions: number;
  balance: number; // > 0 we owe him; < 0 he owes us
};

/** balance = opening + earnings − kharcha − paidByUs + paidByThem − deductions */
export function settle(p: Omit<Settlement, "balance">): Settlement {
  const balance = p.opening + p.earnings - p.kharcha - p.paidByUs + p.paidByThem - p.deductions;
  return { ...p, balance };
}

// ---------- Weeks (Thursday → Wednesday) ----------
function toDate(s: string) {
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}
export function iso(d: Date) {
  return d.toISOString().slice(0, 10);
}
export function addDays(s: string, n: number) {
  const d = toDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
/** The Thursday on or before the given date. */
/** Whole days from a to b (b − a). */
export function daysBetween(a: string, b: string) {
  return Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86_400_000);
}

export function weekStart(s: string) {
  const dow = toDate(s).getUTCDay(); // 0 Sun … 4 Thu
  return addDays(s, -((dow - 4 + 7) % 7));
}
export function generateWeeks(start: string, end: string) {
  const out: { week_number: number; start_date: string; end_date: string }[] = [];
  let s = weekStart(start);
  let n = 1;
  while (s <= end) {
    out.push({ week_number: n++, start_date: s, end_date: addDays(s, 6) });
    s = addDays(s, 7);
  }
  return out;
}
export function weekDays(start: string) {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** Total amount for many counts at the rate effective on each date (per-entry half-up rounding). */
export function amountAtRates(items: { date: string; count: number }[], rates: Rate[], kind: Rate["kind"]): number {
  let total = 0;
  for (const it of items) {
    const r = rateOn(rates, kind, it.date);
    if (r == null) continue;
    total += amountFor(it.count, r);
  }
  return total;
}

// ---------- Universal party ledger ----------
// Sign convention everywhere: balance > 0 → we owe the party; balance < 0 → the party owes us.

export type TxnKind =
  | "kharcha" | "expense" | "salary" | "worker_payment_us" | "worker_payment_them"
  | "sale_receipt" | "adjustment" | "owner_transfer" | "other";
export type Direction = "in" | "out";

/** Kinds that settle money between us and a party. */
const PAYMENT_KINDS: TxnKind[] = ["kharcha", "salary", "worker_payment_us", "worker_payment_them", "sale_receipt"];

/**
 * Effect of one transaction on a party's balance.
 * Payments: money out to the party lowers what we owe; money in from the party raises it.
 * Adjustments (no cash moves): "in" = deduction from the party, "out" = credit to the party.
 * Expenses / other / owner transfers do not change a party balance.
 * Mirrors the SQL view public.party_ledger.
 */
export function txnEffect(kind: TxnKind, direction: Direction, amount: number): number {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("amount must be a positive integer");
  if (kind === "adjustment") return direction === "in" ? -amount : amount;
  if (PAYMENT_KINDS.includes(kind)) return direction === "out" ? -amount : amount;
  return 0;
}

/** Cash moves only for real payments; adjustments are book entries. */
export function isCashMovement(kind: TxnKind) {
  return kind !== "adjustment";
}

export type LedgerItem = {
  date: string;
  /** Signed effect on the balance (+ we owe more, − we owe less). */
  amount: number;
  label: string;
  /** Items in the same group (e.g. one week's earnings) merge into one row. */
  group?: string;
  /** Free tag for summaries (e.g. "work", "kharcha", "invoice"). */
  tag?: string;
  ref?: string;
  note?: string | null;
  bricks?: number;
  pending?: number;
};
export type LedgerRow = Required<Pick<LedgerItem, "date" | "amount" | "label">> & Omit<LedgerItem, "date" | "amount" | "label"> & { running: number };
export type Statement = {
  broughtForward: number;
  rows: LedgerRow[];
  credits: number;
  debits: number;
  closing: number;
};

/**
 * Statement for a period [from, to] (inclusive, ISO dates; either may be omitted).
 * Brought forward = opening + everything before `from`. Closing = brought forward + period rows.
 */
export function statement(opening: number, items: LedgerItem[], from?: string, to?: string): Statement {
  let bf = opening;
  const inRange: LedgerItem[] = [];
  for (const it of items) {
    if (!Number.isInteger(it.amount)) throw new Error("ledger amounts must be integers");
    if (from && it.date < from) bf += it.amount;
    else if (!to || it.date <= to) inRange.push(it);
  }
  const merged: LedgerItem[] = [];
  const byGroup = new Map<string, LedgerItem>();
  for (const it of inRange) {
    if (it.group) {
      const g = byGroup.get(it.group);
      if (g) {
        g.amount += it.amount;
        g.bricks = (g.bricks ?? 0) + (it.bricks ?? 0);
        g.pending = (g.pending ?? 0) + (it.pending ?? 0);
        if (it.date < g.date) g.date = it.date;
        continue;
      }
      const copy = { ...it };
      byGroup.set(it.group, copy);
      merged.push(copy);
    } else merged.push({ ...it });
  }
  // Stable sort by date keeps the caller's order (earnings before payments) within a day.
  const sorted = merged.map((m, i) => ({ m, i })).sort((a, b) => a.m.date.localeCompare(b.m.date) || a.i - b.i).map((x) => x.m);
  let run = bf;
  let credits = 0;
  let debits = 0;
  const rows = sorted.map((r) => {
    run += r.amount;
    if (r.amount >= 0) credits += r.amount;
    else debits -= r.amount;
    return { ...r, running: run } as LedgerRow;
  });
  return { broughtForward: bf, rows, credits, debits, closing: run };
}

// ---------- Sales invoices ----------
/** "thousand" = brick types, rate per 1000 bricks; "load" = roray (broken bricks), rate per trolley/rehra load. */
export type Unit = "thousand" | "load";
export type SaleLine = { quantity: number; rate_per_1000: number; unit?: Unit | string | null };
export type InvoiceTotal = { gross: number; discount: number; delivery: number; total: number; bricks: number; loads: number };

export const isLoad = (unit: string | null | undefined) => unit === "load";

/** Loads in hundredths (0.5 load → 50), or null when the number has more than two decimals. */
export function loadHundredths(loads: number): number | null {
  const c = Math.round(loads * 100);
  return Math.abs(c - loads * 100) < 1e-6 ? c : null;
}
/** A valid quantity for this unit: whole bricks, or roray loads with up to two decimals (0.5, 1.25). */
export function validQuantity(quantity: number, unit?: string | null): boolean {
  if (!(quantity > 0)) return false;
  return isLoad(unit) ? loadHundredths(quantity) != null : Number.isInteger(quantity);
}

/** One sale line's amount. Bricks: qty × rate / 1000 rounded half-up; roray: loads (half loads allowed) × rate per load,
 *  rounded half-up to the rupee. Integer math in hundredths of a load. Mirrors SQL line_amount(). */
export function lineAmount(quantity: number, rate: number, unit?: string | null): number {
  if (!isLoad(unit)) return amountFor(quantity, rate);
  const c = loadHundredths(quantity);
  if (c == null || !Number.isInteger(rate)) throw new Error("loads can have at most two decimals; rate must be whole rupees");
  if (quantity < 0 || rate < 0) throw new Error("negative values not allowed");
  return Math.floor((c * rate + 50) / 100);
}

/** total = Σ(line amounts, each rounded half-up) − discount + delivery. Mirrors SQL view public.sale_totals. */
export function invoiceTotal(lines: SaleLine[], discount = 0, delivery = 0): InvoiceTotal {
  if (!Number.isInteger(discount) || !Number.isInteger(delivery) || discount < 0 || delivery < 0) {
    throw new Error("discount and delivery must be whole, non-negative rupees");
  }
  let gross = 0;
  let bricks = 0;
  let loads = 0;
  for (const l of lines) {
    if (!validQuantity(l.quantity, l.unit)) throw new Error(isLoad(l.unit) ? "loads must be more than 0, with at most two decimals" : "quantity must be a positive whole number");
    gross += lineAmount(l.quantity, l.rate_per_1000, l.unit);
    if (isLoad(l.unit)) loads += loadHundredths(l.quantity)!;
    else bricks += l.quantity;
  }
  loads /= 100;
  const total = gross - discount + delivery;
  if (total < 0) throw new Error("discount is larger than the invoice");
  return { gross, discount, delivery, total, bricks, loads };
}

// ---------- Kacha (dry, unbaked) bricks ----------
export type RawType = "brick" | "9t";
export type StoreSource = "patheer" | "outsource" | "opening" | "adjust";

/** Kacha store per type: stacked in (patheer / outsource / opening / correction) − loaded by rehra from the store.
 *  Mirrors SQL view public.raw_store_stock. */
export function kachaStore(
  entries: { raw_type: RawType | string; source: StoreSource | string; count: number }[],
  loads: { raw_type: RawType | string; from_store: boolean; count: number }[],
) {
  const out: Record<RawType, { stacked: number; used: number; balance: number }> = {
    brick: { stacked: 0, used: 0, balance: 0 },
    "9t": { stacked: 0, used: 0, balance: 0 },
  };
  for (const e of entries) {
    if (!Number.isInteger(e.count) || e.count === 0) throw new Error("count must be a non-zero whole number");
    if (e.count < 0 && e.source !== "adjust") throw new Error("only corrections can be negative");
    const r = out[e.raw_type as RawType];
    if (r) r.stacked += e.count;
  }
  for (const l of loads) {
    const r = out[l.raw_type as RawType];
    if (r && l.from_store) r.used += l.count;
  }
  for (const r of Object.values(out)) r.balance = r.stacked - r.used;
  return out;
}

/** Gair check: kacha loaded into a gair vs pakki bricks out of it. difference > 0 = fewer came out (loss / breakage).
 *  Mirrors SQL view public.gair_check (diff = loaded − produced). */
export function gairCheck(loaded: number, produced: number) {
  const difference = loaded - produced;
  const status: "equal" | "short" | "over" | "empty" = !loaded && !produced ? "empty" : difference === 0 ? "equal" : difference > 0 ? "short" : "over";
  // Share of the loaded bricks that didn't come out, in tenths of a percent (integer math).
  const lossPermille = loaded > 0 ? Math.round((difference * 1000) / loaded) : 0;
  return { difference, status, lossPermille };
}

/** Kiln in / out per week (Thu–Wed): kacha bricks & 9t tiles rehra loaded in (and how many from the kacha store),
 *  and pakki bricks & 9t tiles nakasi took out. Newest week first. */
export type KilnWeekRow = { week: string; inBricks: number; in9t: number; inStore: number; outBricks: number; out9t: number };
export function kilnByWeek(
  entries: { stage: string; entry_date: string; count: number; raw_type?: string | null; from_store?: boolean | null; quality_id?: string | null }[],
  isNineT: (qualityId: string | null | undefined) => boolean,
): KilnWeekRow[] {
  const m = new Map<string, KilnWeekRow>();
  for (const e of entries) {
    const week = weekStart(e.entry_date);
    let r = m.get(week);
    if (!r) m.set(week, (r = { week, inBricks: 0, in9t: 0, inStore: 0, outBricks: 0, out9t: 0 }));
    const n = Number(e.count);
    if (e.stage === "rehra") {
      if (e.raw_type === "9t") r.in9t += n;
      else r.inBricks += n;
      if (e.from_store) r.inStore += n;
    } else if (e.stage === "nakasi") {
      if (isNineT(e.quality_id)) r.out9t += n;
      else r.outBricks += n;
    }
  }
  return [...m.values()].sort((a, b) => b.week.localeCompare(a.week));
}

/** One bill for several sales: Σ sale totals, Σ received against those sales, and what is still due on them. */
export function billTotals(sales: { total: number; received: number }[]) {
  const total = sales.reduce((s, x) => s + x.total, 0);
  const received = sales.reduce((s, x) => s + x.received, 0);
  return { total, received, due: total - received };
}

// ---------- Fuel khatta (coal / wood / boora from agents) ----------
/** Quantity typed with up to 3 decimals ("32.5" ton) → thousandths, as a whole number. null if not a valid quantity. */
export function parseQtyMilli(v: string): number | null {
  const ascii = v.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  const m = ascii.replace(/,/g, "").trim().match(/^(\d+)(?:\.(\d{1,3}))?$/);
  if (!m) return null;
  return Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0"));
}
/** Purchase amount = quantity × rate, rounded half-up to whole rupees (quantity in thousandths, so no float error). */
export function purchaseAmount(qtyMilli: number, rate: number): number {
  if (!Number.isInteger(qtyMilli) || !Number.isInteger(rate) || qtyMilli < 0 || rate < 0) throw new Error("quantity and rate must be whole, non-negative");
  return Math.floor((qtyMilli * rate + 500) / 1000);
}
/** Full cost per unit (material + fare) ÷ quantity, rounded half-up; null without a quantity. */
export function landedRate(amount: number, fare: number, qtyMilli: number | null): number | null {
  if (!qtyMilli || qtyMilli <= 0) return null;
  return Math.floor(((amount + fare) * 1000 + Math.floor(qtyMilli / 2)) / qtyMilli);
}
/** What we owe an agent: opening + purchases − payments (positive = we owe them). Mirrors view supplier_accounts. */
export function supplierAccount(p: { opening: number; purchases: number; payments: number; fareOnBill?: number; bricksSold?: number }) {
  const balance = p.opening + p.purchases + (p.fareOnBill ?? 0) - p.payments - (p.bricksSold ?? 0);
  return { balance, weOwe: Math.max(0, balance), advance: Math.max(0, -balance) };
}

// ---------- Customer-specific rates ----------
/** The rate a new sale line starts with: the customer's own saved rate, else what they last paid for this type,
 *  else what anyone last paid. Blank (null) when none is known. */
export function suggestRate(saved: number | null | undefined, lastForCustomer: number | null | undefined, lastAny: number | null | undefined): number | null {
  for (const r of [saved, lastForCustomer, lastAny]) if (r != null && Number(r) > 0) return Number(r);
  return null;
}

// ---------- Customer statement of account ----------
/** A customer's running account: opening due, each sale (Dr — they owe more), each payment (Cr — they owe less).
 *  Refunds/money paid back to them count as Dr. Positive balance = the customer owes us. Mirrors view customer_accounts. */
export function customerStatement(
  openingDue: number,
  sales: { date: string; total: number; label: string; ref?: string }[],
  money: { date: string; amount: number; direction: "in" | "out" | string; label: string; ref?: string }[],
) {
  const items: LedgerItem[] = [
    ...sales.map((x) => ({ date: x.date, amount: x.total, label: x.label, ...(x.ref ? { ref: x.ref } : {}) })),
    ...money.map((x) => ({ date: x.date, amount: x.direction === "in" ? -x.amount : x.amount, label: x.label, ...(x.ref ? { ref: x.ref } : {}) })),
  ];
  const st = statement(openingDue, items);
  return { ...st, debit: st.credits, credit: st.debits };
}

// ---------- Stock ----------
/** Finished stock per stock-quality: nakasi output − sales (mapped to stock quality) + adjustments. */
export function finishedStock(
  produced: { quality_id: string; count: number }[],
  sold: { stock_quality_id: string | null; quantity: number }[],
  adjustments: { quality_id: string | null; delta: number }[],
) {
  const m = new Map<string, { produced: number; sold: number; adjusted: number; balance: number }>();
  const get = (q: string) => {
    let r = m.get(q);
    if (!r) m.set(q, (r = { produced: 0, sold: 0, adjusted: 0, balance: 0 }));
    return r;
  };
  for (const p of produced) get(p.quality_id).produced += p.count;
  for (const s of sold) if (s.stock_quality_id) get(s.stock_quality_id).sold += s.quantity;
  for (const a of adjustments) if (a.quality_id) get(a.quality_id).adjusted += a.delta;
  for (const r of m.values()) r.balance = r.produced - r.sold + r.adjusted;
  return m;
}

/** Raw (unbaked) stock at the yard: patheer confirmed − loaded into the kiln by rehra + adjustments. */
export function rawStock(confirmedMade: number, loaded: number, adjusted = 0) {
  return { made: confirmedMade, loaded, adjusted, balance: confirmedMade - loaded + adjusted };
}

// ---------- Season profit & loss (accrual) ----------
export type Pnl = {
  sales: number; otherIncome: number; workerCost: number; salaries: number; expenses: number; profit: number;
};
/** profit = sales + other income − (patheer/rehra/nakasi earnings + salaries + expenses). Kharcha is an advance, not a cost. */
export function seasonPnl(p: Omit<Pnl, "profit">): Pnl {
  return { ...p, profit: p.sales + p.otherIncome - p.workerCost - p.salaries - p.expenses };
}

// ---------- Owners (the two brothers) ----------
export type OwnerTxn = {
  kind: TxnKind; direction: Direction; amount: number; method: string;
  handler_user_id: string; to_user_id?: string | null;
};
export type OwnerPosition = {
  received: number; paid: number; transfersIn: number; transfersOut: number; net: number; cashInHand: number;
};

/** Each owner's money position. Adjustments are excluded (no money moved). */
export function ownerPosition(txns: OwnerTxn[], ownerId: string): OwnerPosition {
  const p = { received: 0, paid: 0, transfersIn: 0, transfersOut: 0, net: 0, cashInHand: 0 };
  for (const x of txns) {
    if (!isCashMovement(x.kind)) continue;
    const cash = x.method === "cash";
    if (x.kind === "owner_transfer") {
      if (x.handler_user_id === ownerId) { p.transfersOut += x.amount; if (cash) p.cashInHand -= x.amount; }
      if (x.to_user_id === ownerId) { p.transfersIn += x.amount; if (cash) p.cashInHand += x.amount; }
      continue;
    }
    if (x.handler_user_id !== ownerId) continue;
    if (x.direction === "in") { p.received += x.amount; if (cash) p.cashInHand += x.amount; }
    else { p.paid += x.amount; if (cash) p.cashInHand -= x.amount; }
  }
  p.net = p.received - p.paid + p.transfersIn - p.transfersOut;
  return p;
}

/**
 * Equal (50/50) partners: the owner holding more net business money gives the other half the difference
 * so both end level. Odd rupee rounds half-up.
 */
export function brothersSettlement(netA: number, netB: number): { from: "A" | "B" | null; amount: number } {
  const diff = netA - netB;
  if (diff === 0) return { from: null, amount: 0 };
  const amount = Math.floor((Math.abs(diff) + 1) / 2);
  return { from: diff > 0 ? "A" : "B", amount };
}

// ---------- Input helpers ----------
/** Accept Urdu/Arabic-Indic digits from phone keyboards; keep only 0-9 (and an optional leading minus). */
export function normalizeDigits(raw: string, allowNegative = false): string {
  const ascii = raw.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  const neg = allowNegative && ascii.trim().startsWith("-");
  const digits = ascii.replace(/\D/g, "");
  return neg ? `-${digits}` : digits;
}
/** Keep digits and one decimal point (also the Urdu ٫ separator) — for roray loads such as 0.5. */
export function normalizeDecimal(raw: string): string {
  const ascii = raw.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[٫]/g, ".");
  const [whole = "", ...rest] = ascii.replace(/[^\d.]/g, "").split(".");
  return rest.length ? `${whole}.${rest.join("")}` : whole;
}
/** Parse roray loads (up to two decimals: 0.5, 1.25); null for blank / invalid / more decimals. */
export function parseLoads(raw: string): number | null {
  const s = normalizeDecimal(raw);
  if (s === "" || s === ".") return null;
  const n = Number(s.startsWith(".") ? `0${s}` : s);
  return Number.isFinite(n) && loadHundredths(n) != null ? n : null;
}
/** Parse a sale quantity: roray loads may be decimal, bricks are whole. */
export function parseQty(raw: string, unit?: string | null): number | null {
  if (isLoad(unit)) return parseLoads(raw);
  return /[.٫]/.test(raw) ? null : parseWhole(raw); // bricks are whole: "3000.5" is not read as 30005
}
/** Parse a whole number; returns null for blank / invalid. */
export function parseWhole(raw: string, allowNegative = false): number | null {
  const s = normalizeDigits(raw, allowNegative);
  if (s === "" || s === "-") return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}
/** First day of the month for an ISO date. */
export function monthStart(s: string) {
  return `${s.slice(0, 7)}-01`;
}
/** Last day of the month for an ISO date. */
export function monthEnd(s: string) {
  const [y, m] = s.split("-").map(Number) as [number, number];
  return iso(new Date(Date.UTC(y, m, 0)));
}

// ---------- Sales & stock (brick types) ----------
export const LOW_STOCK = 10_000;
export type StockStatus = "ok" | "low" | "out" | "negative";

/** Available = opening + produced (+ adjustments); remaining = available − sold. Mirrors SQL view finished_stock. */
export function stockRow(p: { opening: number; produced: number; sold: number; adjusted?: number }, low = LOW_STOCK) {
  const available = p.opening + p.produced + (p.adjusted ?? 0);
  const remaining = available - p.sold;
  const status: StockStatus = remaining < 0 ? "negative" : remaining === 0 ? "out" : remaining < low ? "low" : "ok";
  return { available, remaining, status };
}

/** Can this quantity be sold, given what is in stock and what earlier lines of the same sale already take? */
export function canSell(remaining: number, qty: number, alreadyTaken = 0) {
  return qty > 0 && qty + alreadyTaken <= remaining;
}

/**
 * Customer account: outstanding = opening due + purchases − payments − adjustments.
 * Positive = customer owes us; negative = advance / credit held for the customer.
 */
export function customerAccount(p: { openingDue: number; purchases: number; payments: number; adjustments?: number }) {
  const outstanding = p.openingDue + p.purchases - p.payments - (p.adjustments ?? 0);
  return { outstanding, owes: Math.max(0, outstanding), advance: Math.max(0, -outstanding) };
}

export type Period = "day" | "week" | "month" | "year";
/** Grouping key for a sale date: day = the date, week = its Thursday, month = YYYY-MM, year = YYYY. */
export function periodKey(date: string, period: Period) {
  if (period === "day") return date;
  if (period === "week") return weekStart(date);
  if (period === "month") return date.slice(0, 7);
  return date.slice(0, 4);
}

/** Sum quantity and amount per group, sorted by key (newest first for time periods). */
export function summarize<T extends { quantity: number; amount: number }>(rows: T[], keyOf: (r: T) => string) {
  const m = new Map<string, { key: string; quantity: number; amount: number; count: number }>();
  for (const r of rows) {
    const k = keyOf(r);
    const g = m.get(k) ?? { key: k, quantity: 0, amount: 0, count: 0 };
    g.quantity += r.quantity;
    g.amount += r.amount;
    g.count++;
    m.set(k, g);
  }
  return [...m.values()];
}

// ---------- Daily stock check (match the app against the written nakasi / sales registers) ----------
export type StockMove = { date: string; type: string; produced?: number; sold?: number; adjusted?: number };
export type StockDay = { date: string; produced: number; sold: number; adjusted: number; balance: number };

/**
 * Day-by-day stock for the chosen brick types (null = all) between from and to (inclusive): one row per day that had
 * nakasi output, sales or a correction, each with the stock left at the end of that day. Same formula as stockRow /
 * finished_stock (opening and corrections are "adjusted"), so the last balance equals the Stock summary's remaining.
 */
export function dailyStock(moves: StockMove[], from: string, to: string, types: string[] | null = null) {
  const pick = types ? new Set(types) : null;
  const days = new Map<string, StockDay>();
  let before = 0;
  for (const m of moves) {
    if (pick && !pick.has(m.type)) continue;
    const net = (m.produced ?? 0) - (m.sold ?? 0) + (m.adjusted ?? 0);
    if (m.date < from) { before += net; continue; }
    if (m.date > to) continue;
    const d = days.get(m.date) ?? { date: m.date, produced: 0, sold: 0, adjusted: 0, balance: 0 };
    d.produced += m.produced ?? 0;
    d.sold += m.sold ?? 0;
    d.adjusted += m.adjusted ?? 0;
    days.set(m.date, d);
  }
  let balance = before;
  const rows = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const r of rows) r.balance = balance += r.produced - r.sold + r.adjusted;
  const sum = (k: "produced" | "sold" | "adjusted") => rows.reduce((s, r) => s + r[k], 0);
  return { start: before, days: rows, produced: sum("produced"), sold: sum("sold"), adjusted: sum("adjusted"), end: balance };
}
