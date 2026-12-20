// "All sales" Excel workbook: every sale line date-wise with a total per day, daily and monthly totals per brick type,
// and totals per customer — laid out to be read and compared with the written sales register.
import type { Cell, Sheet } from "@/lib/export";
import { fmtDate, fmtMonth } from "@/lib/i18n";

export type SaleRow = {
  date: string; saleNo: string; customer: string; type: string; typeOrder: number;
  quantity: number; load: boolean; rate: number; amount: number; vehicle: string; driver: string; note: string;
};

const bricksLoads = (rows: SaleRow[]) => ({
  bricks: rows.filter((r) => !r.load).reduce((s, r) => s + r.quantity, 0),
  loads: rows.filter((r) => r.load).reduce((s, r) => s + r.quantity, 0),
  amount: rows.reduce((s, r) => s + r.amount, 0),
  sales: new Set(rows.map((r) => r.saleNo)).size,
});

function groupBy<T>(rows: T[], key: (r: T) => string) {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return m;
}

/** Totals per period (day or month), one column per brick type and roray item that was sold. */
function pivot(rows: SaleRow[], key: (r: SaleRow) => string, label: (k: string) => string, name: string, title: string): Sheet {
  const types = [...new Map(rows.map((r) => [r.type, r])).values()].sort((a, b) => Number(a.load) - Number(b.load) || a.typeOrder - b.typeOrder || a.type.localeCompare(b.type));
  const head: Cell[] = [name === "Daily totals" ? "Date" : "Month", ...types.map((t) => (t.load ? `${t.type} (loads)` : t.type)), "Total bricks", "Roray loads", "Amount (Rs)", "Sales"];
  const line = (lbl: string, rs: SaleRow[]): Cell[] => {
    const t = bricksLoads(rs);
    return [lbl, ...types.map((ty) => rs.filter((r) => r.type === ty.type).reduce((s, r) => s + r.quantity, 0) || null), t.bricks, t.loads || null, t.amount, t.sales];
  };
  const body = [...groupBy(rows, key)].map(([k, rs]) => line(label(k), rs));
  const out: Cell[][] = [head, ...body, [], line("Total", rows)];
  return { name, title, rows: out, header: 0, bold: [out.length - 1], widths: [12, ...types.map((t) => Math.max(10, t.type.length + 2)), 13, 12, 14, 7] };
}

export function salesWorkbook(rows: SaleRow[], asOf: string, business: string): Sheet[] {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.saleNo.localeCompare(b.saleNo) || a.typeOrder - b.typeOrder);
  const upTo = `${business} — all sales up to ${fmtDate(asOf)}`;

  // 1. Every line, date-wise, with a bold total under each day.
  const all: Cell[][] = [["Date", "Sale no.", "Customer", "Brick type", "Quantity", "Unit", "Rate", "Amount (Rs)", "Vehicle", "Driver", "Note"]];
  const bold: number[] = [];
  const totalRow = (label: string, rs: SaleRow[]): Cell[] => {
    const t = bricksLoads(rs);
    return ["", "", label, "", t.bricks, t.loads ? `bricks + ${t.loads} loads` : "bricks", "", t.amount, `${t.sales} sale${t.sales === 1 ? "" : "s"}`, "", ""];
  };
  for (const [date, rs] of groupBy(sorted, (r) => r.date)) {
    rs.forEach((r, i) => all.push([i === 0 ? fmtDate(date) : "", r.saleNo, r.customer, r.type, r.quantity, r.load ? "loads" : "bricks",
      r.rate || null, r.amount, r.vehicle, r.driver, r.note]));
    bold.push(all.length);
    all.push(totalRow(`Total ${fmtDate(date)}`, rs));
    all.push([]);
  }
  bold.push(all.length);
  all.push(totalRow("GRAND TOTAL", sorted));

  // 4. Per customer, biggest first.
  const cust: Cell[][] = [["Customer", "Sales", "Bricks", "Roray loads", "Amount (Rs)", "First sale", "Last sale"]];
  const byCust = [...groupBy(sorted, (r) => r.customer)].map(([c, rs]) => ({ c, rs, t: bricksLoads(rs) })).sort((a, b) => b.t.amount - a.t.amount || a.c.localeCompare(b.c));
  for (const { c, rs, t } of byCust) cust.push([c, t.sales, t.bricks, t.loads || null, t.amount, fmtDate(rs[0]!.date), fmtDate(rs.at(-1)!.date)]);
  const ct = bricksLoads(sorted);
  cust.push([], ["Total", ct.sales, ct.bricks, ct.loads || null, ct.amount, "", ""]);

  return [
    { name: "All sales (date-wise)", title: upTo, rows: all, header: 0, bold, widths: [12, 9, 26, 16, 11, 18, 9, 13, 14, 14, 24] },
    pivot(sorted, (r) => r.date, (d) => fmtDate(d), "Daily totals", `${upTo} — totals per day`),
    pivot(sorted, (r) => r.date.slice(0, 7), (m) => fmtMonth(`${m}-01`), "Monthly totals", `${upTo} — totals per month`),
    { name: "By customer", title: `${upTo} — per customer`, rows: cust, header: 0, bold: [cust.length - 1], widths: [28, 7, 12, 12, 14, 12, 12] },
  ];
}
