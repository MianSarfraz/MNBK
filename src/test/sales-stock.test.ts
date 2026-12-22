import { describe, expect, it } from "vitest";
import { amountFor, billTotals, customerStatement, suggestRate, landedRate, parseQtyMilli, purchaseAmount, supplierAccount, canSell, gairCheck, kilnByWeek, kachaStore, lineAmount, parseLoads, parseQty, customerAccount, invoiceTotal, periodKey, stockRow, summarize, dailyStock, type StockMove } from "@/lib/kiln-math";

describe("sale amounts (Quantity / 1000 × Rate)", () => {
  it("5,000 Awal at Rs 18,000 per 1,000 = Rs 90,000", () => expect(amountFor(5000, 18000)).toBe(90000));
  it("odd quantities round half-up to whole rupees", () => {
    expect(amountFor(1250, 18000)).toBe(22500);
    expect(amountFor(333, 15500)).toBe(5162);
  });
});

describe("customer outstanding", () => {
  it("brief's example: 10,000 Awal @18,000 + 5,000 Doum @15,000 − paid 150,000 = 105,000", () => {
    const purchases = invoiceTotal([{ quantity: 10000, rate_per_1000: 18000 }]).total + invoiceTotal([{ quantity: 5000, rate_per_1000: 15000 }]).total;
    expect(purchases).toBe(255000);
    expect(customerAccount({ openingDue: 0, purchases, payments: 150000 })).toEqual({ outstanding: 105000, owes: 105000, advance: 0 });
  });
  it("opening balance is included", () => {
    expect(customerAccount({ openingDue: 20000, purchases: 180000, payments: 100000 }).outstanding).toBe(100000);
  });
  it("paying more than owed shows as advance, not an error", () => {
    expect(customerAccount({ openingDue: 0, purchases: 90000, payments: 100000 })).toEqual({ outstanding: -10000, owes: 0, advance: 10000 });
  });
});

describe("stock per brick type", () => {
  it("opening 50,000 + production 20,000 = 70,000 available; sell 10,000 → 60,000 remaining", () => {
    expect(stockRow({ opening: 50000, produced: 20000, sold: 10000 })).toEqual({ available: 70000, remaining: 60000, status: "ok" });
  });
  it("flags low, out and negative stock", () => {
    expect(stockRow({ opening: 9000, produced: 0, sold: 0 }).status).toBe("low");
    expect(stockRow({ opening: 1000, produced: 0, sold: 1000 }).status).toBe("out");
    expect(stockRow({ opening: 1000, produced: 0, sold: 1500 }).status).toBe("negative");
  });
  it("cannot sell more than remaining, counting earlier lines of the same sale", () => {
    expect(canSell(60000, 60000)).toBe(true);
    expect(canSell(60000, 60001)).toBe(false);
    expect(canSell(60000, 30000, 40000)).toBe(false);
    expect(canSell(60000, 0)).toBe(false);
  });
});

describe("report grouping", () => {
  it("day / week (Thursday) / month / year keys", () => {
    expect(periodKey("2026-11-25", "day")).toBe("2026-11-25");
    expect(periodKey("2026-11-25", "week")).toBe("2026-11-19");
    expect(periodKey("2026-11-25", "month")).toBe("2026-11");
    expect(periodKey("2026-11-25", "year")).toBe("2026");
  });
  it("sums bricks and rupees per group", () => {
    const rows = [
      { entry_date: "2026-11-24", quantity: 5000, amount: 90000 },
      { entry_date: "2026-11-25", quantity: 2000, amount: 30000 },
      { entry_date: "2026-12-01", quantity: 1000, amount: 18000 },
    ];
    expect(summarize(rows, (r) => periodKey(r.entry_date, "month"))).toEqual([
      { key: "2026-11", quantity: 7000, amount: 120000, count: 2 },
      { key: "2026-12", quantity: 1000, amount: 18000, count: 1 },
    ]);
  });
});

describe("roray (broken bricks) sold by the load", () => {
  it("2 trolleys at Rs 6,500 a load = Rs 13,000 (no ÷1000)", () => expect(lineAmount(2, 6500, "load")).toBe(13000));
  it("brick types still use rate per 1000", () => expect(lineAmount(1250, 18000, "thousand")).toBe(22500));
  it("an invoice mixing bricks and roray counts bricks and loads separately", () => {
    expect(invoiceTotal([{ quantity: 1000, rate_per_1000: 18000 }, { quantity: 3, rate_per_1000: 1500, unit: "load" }])).toEqual(
      { gross: 22500, discount: 0, delivery: 0, total: 22500, bricks: 1000, loads: 3 });
  });
});

describe("part loads of roray (0.5 = half a load)", () => {
  it("half a trolley at Rs 8,000 a load = Rs 4,000", () => expect(lineAmount(0.5, 8000, "load")).toBe(4000));
  it("1.5 loads at 6,500 = 9,750; odd rupee rounds half-up", () => {
    expect(lineAmount(1.5, 6500, "load")).toBe(9750);
    expect(lineAmount(0.5, 8001, "load")).toBe(4001);
  });
  it("loads add up exactly in an invoice", () => {
    expect(invoiceTotal([{ quantity: 0.5, rate_per_1000: 8000, unit: "load" }, { quantity: 1.5, rate_per_1000: 1500, unit: "load" }, { quantity: 0.1, rate_per_1000: 100, unit: "load" }, { quantity: 0.2, rate_per_1000: 100, unit: "load" }]))
      .toMatchObject({ gross: 4000 + 2250 + 10 + 20, loads: 2.3, bricks: 0 });
  });
  it("bricks stay whole; more than two decimals is refused", () => {
    expect(() => invoiceTotal([{ quantity: 1000.5, rate_per_1000: 18000 }])).toThrow();
    expect(() => lineAmount(0.125, 8000, "load")).toThrow();
  });
  it("reading what was typed", () => {
    expect(parseLoads("0.5")).toBe(0.5);
    expect(parseLoads(".5")).toBe(0.5);
    expect(parseLoads("۱٫۵")).toBe(1.5);
    expect(parseLoads("2")).toBe(2);
    expect(parseLoads("0.125")).toBeNull();
    expect(parseLoads("")).toBeNull();
    expect(parseQty("0.5", "load")).toBe(0.5);
    expect(parseQty("3000.5", "thousand")).toBeNull();
    expect(parseQty("3,000", "thousand")).toBe(3000);
  });
});

describe("kacha store", () => {
  it("stacked from patheers and outsource, minus rehra loads from the store, per type", () => {
    const st = kachaStore(
      [{ raw_type: "brick", source: "patheer", count: 30000 }, { raw_type: "brick", source: "outsource", count: 20000 }, { raw_type: "9t", source: "outsource", count: 5000 }, { raw_type: "brick", source: "adjust", count: -1000 }],
      [{ raw_type: "brick", from_store: true, count: 12000 }, { raw_type: "brick", from_store: false, count: 9000 }, { raw_type: "9t", from_store: true, count: 2000 }],
    );
    expect(st).toEqual({ brick: { stacked: 49000, used: 12000, balance: 37000 }, "9t": { stacked: 5000, used: 2000, balance: 3000 } });
  });
  it("only corrections may be negative", () => {
    expect(() => kachaStore([{ raw_type: "brick", source: "outsource", count: -5 }], [])).toThrow();
  });
});

describe("gair check", () => {
  it("80,000 kacha in, 79,000 pakki out → 1,000 short (1.3%)", () => expect(gairCheck(80000, 79000)).toEqual({ difference: 1000, status: "short", lossPermille: 13 }));
  it("equal when everything loaded came out", () => expect(gairCheck(8000, 8000).status).toBe("equal"));
  it("more out than in is flagged (a load missing its gair)", () => expect(gairCheck(1000, 1500)).toMatchObject({ difference: -500, status: "over" }));
});

describe("kiln in / out by week", () => {
  it("adds rehra loads (bricks / 9t, from store) and nakasi output (bricks / 9t) per Thu–Wed week", () => {
    const nineT = (q: string | null | undefined) => q === "q9";
    const rows = kilnByWeek([
      { stage: "rehra", entry_date: "2026-11-19", count: 40000, raw_type: "brick" },               // Thu
      { stage: "rehra", entry_date: "2026-11-25", count: 10000, raw_type: "brick", from_store: true }, // Wed, same week
      { stage: "rehra", entry_date: "2026-11-20", count: 5000, raw_type: "9t" },
      { stage: "nakasi", entry_date: "2026-11-24", count: 30000, quality_id: "qa" },
      { stage: "nakasi", entry_date: "2026-11-24", count: 4000, quality_id: "q9" },
      { stage: "rehra", entry_date: "2026-11-26", count: 1000, raw_type: "brick" },                // next Thu
    ], nineT);
    expect(rows).toEqual([
      { week: "2026-11-26", inBricks: 1000, in9t: 0, inStore: 0, outBricks: 0, out9t: 0 },
      { week: "2026-11-19", inBricks: 50000, in9t: 5000, inStore: 10000, outBricks: 30000, out9t: 4000 },
    ]);
  });
});

describe("combined bill", () => {
  it("adds several sales and what was received against them", () => {
    expect(billTotals([{ total: 90000, received: 50000 }, { total: 30000, received: 0 }, { total: 13000, received: 13000 }])).toEqual({ total: 133000, received: 63000, due: 70000 });
  });
});

describe("fuel khatta", () => {
  it("32.5 ton coal at Rs 28,000 a ton = Rs 910,000", () => expect(purchaseAmount(parseQtyMilli("32.5")!, 28000)).toBe(910000));
  it("odd weights round half-up to whole rupees", () => expect(purchaseAmount(parseQtyMilli("12.345")!, 999)).toBe(12333));
  it("rejects bad quantities", () => { expect(parseQtyMilli("1.2345")).toBeNull(); expect(parseQtyMilli("abc")).toBeNull(); });
  it("owed = opening + purchases − payments; overpaying shows as advance", () => {
    expect(supplierAccount({ opening: 50000, purchases: 1975000, payments: 1000000 })).toEqual({ balance: 1025000, weOwe: 1025000, advance: 0 });
    expect(supplierAccount({ opening: 0, purchases: 100, payments: 300 })).toEqual({ balance: -200, weOwe: 0, advance: 200 });
  });
});

describe("vendors: fare and bricks sold", () => {
  it("owed = opening + material + fare on bill − payments − bricks sold to them", () => {
    expect(supplierAccount({ opening: 0, purchases: 1680000, fareOnBill: 48000, payments: 0, bricksSold: 180000 }).balance).toBe(1548000);
  });
  it("landed cost per ton: (840,000 + 25,000) ÷ 30 = 28,833", () => expect(landedRate(840000, 25000, 30000)).toBe(28833));
  it("no quantity → no per-unit cost", () => expect(landedRate(100, 0, null)).toBeNull());
});

describe("customer statement of account", () => {
  it("opening + sales (Dr) − payments (Cr), running, in date order", () => {
    const st = customerStatement(1000,
      [{ date: "2026-11-14", total: 145000, label: "S-0001" }, { date: "2026-11-20", total: 30000, label: "S-0002" }],
      [{ date: "2026-11-15", amount: 100000, direction: "in", label: "P-0001" }, { date: "2026-11-21", amount: 5000, direction: "out", label: "refund" }]);
    expect(st.rows.map((r) => [r.label, r.running])).toEqual([["S-0001", 146000], ["P-0001", 46000], ["S-0002", 76000], ["refund", 81000]]);
    expect([st.debit, st.credit, st.closing]).toEqual([180000, 100000, 81000]);
  });
});

describe("customer-specific rates", () => {
  it("uses the customer's saved rate first, then their last rate, then anyone's", () => {
    expect(suggestRate(17500, 18000, 19000)).toBe(17500);
    expect(suggestRate(null, 18000, 19000)).toBe(18000);
    expect(suggestRate(undefined, null, 19000)).toBe(19000);
    expect(suggestRate(null, 0, null)).toBeNull();
  });
});

describe("daily stock check", () => {
  const moves: StockMove[] = [
    { date: "2026-10-31", type: "D", adjusted: 20_000 },
    { date: "2026-11-02", type: "D", produced: 5_000 },
    { date: "2026-11-02", type: "D", sold: 3_000 },
    { date: "2026-11-02", type: "T", produced: 1_000 },
    { date: "2026-11-05", type: "D", sold: 2_000 },
    { date: "2026-11-05", type: "D", adjusted: -500 },
    { date: "2026-12-01", type: "D", produced: 9_999 },
  ];
  it("starts from everything before the period and runs a balance day by day", () => {
    const r = dailyStock(moves, "2026-11-01", "2026-11-30", ["D"]);
    expect(r.start).toBe(20_000);
    expect(r.days).toEqual([
      { date: "2026-11-02", produced: 5_000, sold: 3_000, adjusted: 0, balance: 22_000 },
      { date: "2026-11-05", produced: 0, sold: 2_000, adjusted: -500, balance: 19_500 },
    ]);
    expect([r.produced, r.sold, r.adjusted, r.end]).toEqual([5_000, 5_000, -500, 19_500]);
  });
  it("all types together, and all time ends at the same figure as the stock summary", () => {
    expect(dailyStock(moves, "2026-11-01", "2026-11-30").days[0]).toMatchObject({ produced: 6_000, balance: 23_000 });
    const all = dailyStock(moves, "1900-01-01", "2999-12-31", ["D"]);
    expect(all.start).toBe(0);
    expect(all.end).toBe(stockRow({ opening: 20_000, produced: 14_999, sold: 5_000, adjusted: -500 }).remaining);
  });
  it("a period with no movement keeps the stock it started with", () => {
    const r = dailyStock(moves, "2026-11-10", "2026-11-20", ["D"]);
    expect(r.days).toEqual([]);
    expect(r.end).toBe(r.start);
  });
});
