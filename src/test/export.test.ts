import { describe, expect, it } from "vitest";
import { objectsToRows, spreadsheetXml } from "@/lib/export";
import { salesWorkbook } from "@/lib/sales-export";

describe("Excel export", () => {
  it("writes numbers as numbers and escapes text, keeping Urdu intact", () => {
    const xml = spreadsheetXml([{ name: "Sales", rows: [["نام", "Total"], ["A & <B>", 187000], [null, ""]] }]);
    expect(xml).toContain('<Worksheet ss:Name="Sales">');
    expect(xml).toContain('<Data ss:Type="String">نام</Data>');
    expect(xml).toContain('<Data ss:Type="Number">187000</Data>');
    expect(xml).toContain("A &amp; &lt;B&gt;");
    expect(xml).toContain("<Cell/>");
  });
  it("makes sheet names valid and unique", () => {
    const xml = spreadsheetXml([{ name: "a/b", rows: [] }, { name: "a/b", rows: [] }]);
    expect(xml).toContain('ss:Name="a b"');
    expect(xml).toContain('ss:Name="a b 2"');
  });
  it("objects become header + rows, with JSON for nested values", () => {
    expect(objectsToRows([{ a: 1, b: { x: 1 } }, { a: 2, c: null }])).toEqual([["a", "b", "c"], [1, '{"x":1}', null], [2, null, null]]);
  });
});

describe("all sales workbook", () => {
  const row = (date: string, saleNo: string, customer: string, type: string, quantity: number, amount: number, load = false) =>
    ({ date, saleNo, customer, type, typeOrder: type === "Awal" ? 1 : type === "Tirak" ? 6 : 201, quantity, load, rate: 0, amount, vehicle: "", driver: "", note: "" });
  const rows = [
    row("2026-11-02", "S-0002", "Cash Sale (Ali)", "Tirak", 1_000, 14_000),
    row("2026-11-01", "S-0001", "Bashir", "Awal", 3_000, 52_500),
    row("2026-11-01", "S-0001", "Bashir", "Tirak", 1_000, 14_000),
    row("2026-12-05", "S-0003", "Bashir", "Trali Roray", 2, 6_000, true),
  ];
  const [all, daily, monthly, cust] = salesWorkbook(rows, "2026-12-20", "Mian Nawaz Bricks");
  it("lists every line date-wise with a total under each day and a grand total", () => {
    expect(all!.title).toBe("Mian Nawaz Bricks — all sales up to 20/12/2026");
    expect(all!.rows[1]!.slice(0, 5)).toEqual(["01/11/2026", "S-0001", "Bashir", "Awal", 3_000]);
    expect(all!.rows[2]![0]).toBe(""); // date only on the day's first line
    expect(all!.rows[3]!.slice(2, 8)).toEqual(["Total 01/11/2026", "", 4_000, "bricks", "", 66_500]);
    const grand = all!.rows.at(-1)!;
    expect(grand.slice(2, 9)).toEqual(["GRAND TOTAL", "", 5_000, "bricks + 2 loads", "", 86_500, "3 sales"]);
    expect(all!.bold).toContain(all!.rows.length - 1);
  });
  it("daily and monthly totals have one column per brick type, roray last", () => {
    expect(daily!.rows[0]).toEqual(["Date", "Awal", "Tirak", "Trali Roray (loads)", "Total bricks", "Roray loads", "Amount (Rs)", "Sales"]);
    expect(daily!.rows[1]).toEqual(["01/11/2026", 3_000, 1_000, null, 4_000, null, 66_500, 1]);
    expect(monthly!.rows.map((r) => r[0])).toEqual(["Month", "Nov 2026", "Dec 2026", undefined, "Total"]);
    expect(monthly!.rows.at(-1)).toEqual(["Total", 3_000, 2_000, 2, 5_000, 2, 86_500, 3]);
  });
  it("per customer, biggest first", () => {
    expect(cust!.rows.slice(1, 3).map((r) => r[0])).toEqual(["Bashir", "Cash Sale (Ali)"]);
    expect(cust!.rows[1]).toEqual(["Bashir", 2, 4_000, 2, 72_500, "01/11/2026", "05/12/2026"]);
  });
  it("writes a title, header, bold totals, widths and comma numbers into the file", () => {
    const xml = spreadsheetXml([all!]);
    expect(xml).toContain('<Style ss:ID="n"><NumberFormat ss:Format="#,##0"/>');
    expect(xml).toContain('<Row ss:Height="22" ss:StyleID="t">');
    expect(xml).toContain('<Row ss:StyleID="h">');
    expect(xml).toContain('<Row ss:StyleID="b">');
    expect(xml).toContain("<FreezePanes/>");
    expect(xml).toContain('ss:Width="');
  });
});
