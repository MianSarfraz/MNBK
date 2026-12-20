"use client";

import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { fmt, fmtDate, fmtMonth, useT } from "@/lib/i18n";
import { addDays, dailyStock, monthEnd, monthStart, type StockMove } from "@/lib/kiln-math";
import { fetchAll, saleId, saleName, today, useParties, useQualities } from "@/lib/data";
import { downloadExcel } from "@/lib/export";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Empty, PageHeader, PrintHeader, Select, Stat } from "@/components/kit";
import { LetterRow, Sheet } from "@/components/sheet";

type Kiln = Pick<Tables<"kiln_entries">, "id" | "entry_date" | "quality_id" | "count" | "party_id" | "firing_ref" | "notes">;
type Line = Tables<"sale_lines">;
type Adj = Pick<Tables<"stock_adjustments">, "id" | "entry_date" | "quality_id" | "delta" | "reason" | "is_opening">;

const TICKS = "mnb-daily-check";

/** Daily stock check: one row per day — nakasi out, sold, corrections and stock left — to tick off against the written registers. */
export default function DailyStockPage() {
  const { t } = useT();
  const qualities = useQualities();
  const parties = useParties();
  const [month, setMonth] = useState(monthStart(today()));
  const [allTime, setAllTime] = useState(false);
  const [type, setType] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  useEffect(() => { try { setTicks(JSON.parse(localStorage.getItem(TICKS) ?? "{}")); } catch { /* ignore */ } }, []);
  const from = allTime ? "1900-01-01" : month;
  const to = allTime ? "2999-12-31" : monthEnd(month);

  // Everything, all time: the stock at the start of a month depends on every day before it.
  const data = useQuery({
    queryKey: ["daily-stock"],
    queryFn: async () => {
      const [kiln, lines, adj] = await Promise.all([
        fetchAll<Kiln>((a, b) => supabase.from("kiln_entries").select("id, entry_date, quality_id, count, party_id, firing_ref, notes")
          .eq("stage", "nakasi").is("deleted_at", null).order("entry_date").order("id").range(a, b)),
        fetchAll<Line>((a, b) => supabase.from("sale_lines").select("*").order("entry_date").order("invoice_no").range(a, b)),
        fetchAll<Adj>((a, b) => supabase.from("stock_adjustments").select("id, entry_date, quality_id, delta, reason, is_opening")
          .eq("stock", "finished").is("deleted_at", null).order("entry_date").order("id").range(a, b)),
      ]);
      return { kiln, lines, adj };
    },
  });

  const qs = qualities.data ?? [];
  const types = qs.filter((q) => q.kind === "nakasi").sort((a, b) => a.sort_order - b.sort_order);
  const typeName = (id: string | null | undefined) => qs.find((q) => q.id === id)?.name_en ?? "—";
  /** The brick type whose stock a sold item comes out of (older sale names are linked to one); null = not stock (roray). */
  const stockType = (id: string | null) => {
    const q = qs.find((x) => x.id === id);
    if (!q || q.unit === "load") return null;
    return q.kind === "nakasi" ? q.id : q.stock_quality_id;
  };
  const partyName = (id: string | null) => (parties.data ?? []).find((p) => p.id === id)?.name ?? "—";

  const kiln = data.data?.kiln ?? [];
  const sales = useMemo(() => (data.data?.lines ?? []).map((l) => ({ ...l, stock: stockType(l.quality_id) })).filter((l) => l.stock),
    [data.data, qs]); // eslint-disable-line react-hooks/exhaustive-deps
  const adj = data.data?.adj ?? [];
  const moves: StockMove[] = [
    ...kiln.map((k) => ({ date: k.entry_date, type: k.quality_id ?? "", produced: Number(k.count) })),
    ...sales.map((l) => ({ date: l.entry_date!, type: l.stock!, sold: Number(l.quantity) })),
    ...adj.map((a) => ({ date: a.entry_date, type: a.quality_id ?? "", adjusted: Number(a.delta) })),
  ];
  const r = dailyStock(moves, from, to, type ? [type] : null);
  const inType = (id: string | null) => !type || id === type;
  const dayKiln = (d: string) => kiln.filter((k) => k.entry_date === d && inType(k.quality_id));
  const daySales = (d: string) => sales.filter((l) => l.entry_date === d && inType(l.stock));
  const dayAdj = (d: string) => adj.filter((a) => a.entry_date === d && inType(a.quality_id));

  const tickKey = (d: string) => `${type || "all"}:${d}`;
  const toggle = (d: string) => setTicks((m) => {
    const n = { ...m, [tickKey(d)]: !m[tickKey(d)] };
    if (!n[tickKey(d)]) delete n[tickKey(d)];
    localStorage.setItem(TICKS, JSON.stringify(n));
    return n;
  });
  const matched = r.days.filter((d) => ticks[tickKey(d.date)]).length;
  const label = `${allTime ? t("allTime") : fmtMonth(month)} — ${type ? typeName(type) : t("allTypes")}`;

  function excel() {
    downloadExcel(`daily-stock-${allTime ? "all" : month.slice(0, 7)}-${type ? typeName(type) : "all"}`, [
      { name: "Daily stock", rows: [
        ["Date", "Nakasi out", "Sold", "Corrections", "Stock left", "Matched"],
        ["Stock at start", null, null, null, r.start, null],
        ...r.days.map((d) => [d.date, d.produced, d.sold, d.adjusted, d.balance, ticks[tickKey(d.date)] ? "Yes" : ""]),
        ["Total", r.produced, r.sold, r.adjusted, r.end, `${matched} / ${r.days.length}`],
      ] },
      { name: "Nakasi entries", rows: [["Date", "Brick type", "Quantity", "Worker", "Gair", "Note"],
        ...kiln.filter((k) => k.entry_date >= from && k.entry_date <= to && inType(k.quality_id))
          .map((k) => [k.entry_date, typeName(k.quality_id), Number(k.count), k.party_id ? partyName(k.party_id) : "", k.firing_ref ?? "", k.notes ?? ""])] },
      { name: "Sales", rows: [["Date", "Sale", "Customer", "Brick type", "Quantity", "Vehicle", "Driver"],
        ...sales.filter((l) => l.entry_date! >= from && l.entry_date! <= to && inType(l.stock))
          .map((l) => [l.entry_date, saleId(l.invoice_no), saleName(partyName(l.customer_id), l.buyer_name), typeName(l.quality_id), Number(l.quantity), l.vehicle_no ?? "", l.driver_name ?? ""])] },
    ]);
  }

  return (
    <div className="space-y-3">
      <PrintHeader title={t("dailyCheck")} sub={label} />
      <PageHeader title={t("dailyCheck")} sub={t("dailyCheckHelp")} actions={<>
        <Link href="/stock" className="inline-flex h-9 items-center rounded-md border bg-card px-3 text-sm">{t("stockSummary")} →</Link>
        <Button variant="outline" size="sm" onClick={excel}>Excel</Button>
        <Button variant="outline" size="sm" onClick={() => window.print()}>{t("print")} / PDF</Button>
      </>} />

      <div className="no-print flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-lg border bg-card">
          <button className="h-9 px-3 text-lg disabled:opacity-40" disabled={allTime} onClick={() => setMonth(monthStart(addDays(month, -1)))} aria-label="previous month">‹</button>
          <span className="min-w-24 text-center text-sm font-semibold">{allTime ? t("allTime") : fmtMonth(month)}</span>
          <button className="h-9 px-3 text-lg disabled:opacity-40" disabled={allTime} onClick={() => setMonth(monthStart(addDays(monthEnd(month), 1)))} aria-label="next month">›</button>
        </div>
        <label className="flex items-center gap-2 text-sm"><Switch checked={allTime} onCheckedChange={setAllTime} />{t("allTime")}</label>
        <Select aria-label={t("brickType")} className="h-9 w-48" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">{t("allTypes")}</option>
          {types.filter((q) => q.is_active || moves.some((m) => m.type === q.id)).map((q) => <option key={q.id} value={q.id}>{q.name_en}</option>)}
        </Select>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Stat label={t("stockAtStart")} value={r.start} />
        <Stat label={t("nakasiOut")} value={r.produced} tone="good" />
        <Stat label={t("sold")} value={r.sold} />
        <Stat label={t("stockAtEnd")} value={r.end} tone={r.end < 0 ? "bad" : undefined} />
        <Stat label={t("daysMatched")} value={matched} sub={`${t("of")} ${r.days.length}`} tone={r.days.length && matched === r.days.length ? "good" : "warn"} />
      </div>

      <Sheet minWidth={760}>
        <thead>
          <LetterRow cols={7} />
          <tr>
            <th className="rn">#</th><th className="w-36">{t("date")}</th><th className="n">{t("nakasiOut")}</th><th className="n">{t("sold")}</th>
            <th className="n">{t("corrections")}</th><th className="n">{t("stockLeft")}</th><th className="w-24 text-center">{t("matchedCol")}</th><th className="no-print w-24" />
          </tr>
        </thead>
        <tbody>
          <tr className="bg-muted/40"><td className="rn" /><td className="px-2 text-muted-foreground">{t("stockAtStart")}</td><td /><td /><td /><td className="n num font-semibold">{fmt(r.start)}</td><td /><td className="no-print" /></tr>
          {r.days.map((d, i) => {
            const on = open === d.date;
            const done = !!ticks[tickKey(d.date)];
            return (
              <Fragment key={d.date}>
                <tr className={done ? "bg-success/10" : ""}>
                  <td className="rn">{i + 1}</td>
                  <td className="px-2 font-medium">{fmtDate(d.date)}</td>
                  <td className="n num">{d.produced ? fmt(d.produced) : ""}</td>
                  <td className="n num">{d.sold ? fmt(d.sold) : ""}</td>
                  <td className="n num">{d.adjusted ? fmt(d.adjusted) : ""}</td>
                  <td className={`n num font-semibold ${d.balance < 0 ? "text-destructive" : ""}`}>{fmt(d.balance)}</td>
                  <td className="text-center"><input type="checkbox" className="h-4 w-4" checked={done} onChange={() => toggle(d.date)} aria-label={`${t("matchedCol")} ${d.date}`} /></td>
                  <td className="no-print px-1"><Button size="sm" variant="outline" className="h-7 w-full" onClick={() => setOpen(on ? null : d.date)}>{on ? t("hide") : t("entries")}</Button></td>
                </tr>
                {on && <tr><td colSpan={8} className="bg-muted/30 p-2"><DayDetail kiln={dayKiln(d.date)} sales={daySales(d.date)} adj={dayAdj(d.date)} typeName={typeName} partyName={partyName} showTypes={!type} /></td></tr>}
              </Fragment>
            );
          })}
          <tr className="total"><td className="rn" /><td>{t("total")}</td><td className="n num">{fmt(r.produced)}</td><td className="n num">{fmt(r.sold)}</td>
            <td className="n num">{r.adjusted ? fmt(r.adjusted) : ""}</td><td className="n num">{fmt(r.end)}</td><td className="text-center">{matched} / {r.days.length}</td><td className="no-print" /></tr>
        </tbody>
      </Sheet>
      {!data.isLoading && !r.days.length && <Empty>{t("dailyEmpty")}</Empty>}
      <p className="no-print text-xs text-muted-foreground">{t("dailyCheckTip")}</p>
    </div>
  );
}

function DayDetail({ kiln, sales, adj, typeName, partyName, showTypes }: {
  kiln: Kiln[]; sales: (Line & { stock: string | null })[]; adj: Adj[];
  typeName: (id: string | null | undefined) => string; partyName: (id: string | null) => string; showTypes: boolean;
}) {
  const { t } = useT();
  // Per brick type for the day — what to compare with each line of the written register.
  const byType = new Map<string, { out: number; sold: number }>();
  for (const k of kiln) { const g = byType.get(k.quality_id ?? "") ?? { out: 0, sold: 0 }; g.out += Number(k.count); byType.set(k.quality_id ?? "", g); }
  for (const l of sales) { const g = byType.get(l.stock ?? "") ?? { out: 0, sold: 0 }; g.sold += Number(l.quantity); byType.set(l.stock ?? "", g); }
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      {showTypes && (
        <div className="space-y-1">
          <div className="text-xs font-semibold">{t("byBrickType")}</div>
          <Sheet>
            <thead><tr><th>{t("brickType")}</th><th className="n">{t("nakasiOut")}</th><th className="n">{t("sold")}</th></tr></thead>
            <tbody>{[...byType].map(([id, g]) => <tr key={id}><td className="px-2">{typeName(id)}</td><td className="n num">{g.out ? fmt(g.out) : ""}</td><td className="n num">{g.sold ? fmt(g.sold) : ""}</td></tr>)}</tbody>
          </Sheet>
        </div>
      )}
      <div className="space-y-1">
        <div className="text-xs font-semibold">{t("nakasi")} ({kiln.length})</div>
        {kiln.length ? (
          <Sheet>
            <thead><tr><th>{t("brickType")}</th><th className="n">{t("bricksCol")}</th><th>{t("nakasiWorker")}</th><th>{t("firingRef")}</th></tr></thead>
            <tbody>{kiln.map((k) => <tr key={k.id}><td className="px-2">{typeName(k.quality_id)}</td><td className="n num">{fmt(Number(k.count))}</td><td className="px-2">{k.party_id ? partyName(k.party_id) : "—"}</td><td className="px-2">{k.firing_ref ?? "—"}</td></tr>)}</tbody>
          </Sheet>
        ) : <div className="text-xs text-muted-foreground">—</div>}
      </div>
      <div className="space-y-1 lg:col-span-1">
        <div className="text-xs font-semibold">{t("sales")} ({sales.length})</div>
        {sales.length ? (
          <Sheet>
            <thead><tr><th>{t("saleNo")}</th><th>{t("customer")}</th><th>{t("brickType")}</th><th className="n">{t("bricksCol")}</th><th>{t("vehicle")}</th></tr></thead>
            <tbody>{sales.map((l) => <tr key={l.item_id}><td className="px-2">{saleId(l.invoice_no)}</td><td className="px-2">{saleName(partyName(l.customer_id), l.buyer_name)}</td>
              <td className="px-2">{typeName(l.quality_id)}</td><td className="n num">{fmt(Number(l.quantity))}</td><td className="px-2">{l.vehicle_no ?? "—"}</td></tr>)}</tbody>
          </Sheet>
        ) : <div className="text-xs text-muted-foreground">—</div>}
        {adj.length > 0 && <div className="pt-1 text-xs">{t("corrections")}: {adj.map((a) => `${typeName(a.quality_id)} ${fmt(Number(a.delta))} (${a.is_opening ? t("openingStock") : a.reason})`).join(", ")}</div>}
      </div>
    </div>
  );
}
