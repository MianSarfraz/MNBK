"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { fmt, fmtDate, useT } from "@/lib/i18n";
import { customerStatement, parseWhole } from "@/lib/kiln-math";
import { customerId, fetchAll, paymentId, useCustomerAccounts, useQualities, errMsg, saveCustomerRates, savedRate, useCustomerRates } from "@/lib/data";
import { Sheet as Drawer, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Stat } from "@/components/kit";
import { Cell, LetterRow, Sheet } from "@/components/sheet";
import { NewPaymentRow } from "@/views/payments";

/** All sales and money for one customer (for the statement of account). */
export function useCustomerLedger(id: string, enabled = true) {
  return useQuery({
    queryKey: ["customer-ledger", id],
    enabled: enabled && !!id,
    queryFn: async () => {
      const [sales, money, lines] = await Promise.all([
        fetchAll<Tables<"sale_totals">>((a, b) => supabase.from("sale_totals").select("*").eq("customer_id", id).order("entry_date").order("invoice_no").range(a, b)),
        fetchAll<Tables<"transactions">>((a, b) => supabase.from("transactions").select("*").eq("party_id", id).is("deleted_at", null).order("entry_date").order("ref_no").range(a, b)),
        fetchAll<Tables<"sale_lines">>((a, b) => supabase.from("sale_lines").select("*").eq("customer_id", id).order("entry_date").range(a, b)),
      ]);
      return { sales, money, lines };
    },
  });
}

/** Statement of account: opening, sales (Dr), payments received (Cr), running balance receivable. */
export function CustomerStatement({ id, openingDue, limit }: { id: string; openingDue: number; limit?: number }) {
  const { t } = useT();
  const q = useCustomerLedger(id);
  const qualities = useQualities();
  const qName = (qid: string | null) => (qualities.data ?? []).find((x) => x.id === qid)?.name_en ?? "—";
  // "3,000 Awal + 1,000 Doum" — what was sold, by brick type (roray in loads).
  const saleDetail = (saleId: string | null) => {
    const ls = (q.data?.lines ?? []).filter((l) => l.sale_id === saleId);
    const buyer = ls.find((l) => l.buyer_name)?.buyer_name;
    const what = ls.map((l) => `${fmt(Number(l.quantity))}${l.unit === "load" ? ` ${t("loads")}` : ""} ${qName(l.quality_id)}`).join(" + ") || t("saleLabel");
    return buyer ? `${buyer} · ${what}` : what;
  };
  const st = useMemo(() => customerStatement(openingDue,
    (q.data?.sales ?? []).map((s) => ({
      date: s.entry_date!, total: Number(s.total), ref: `sale:${s.sale_id}`,
      label: saleDetail(s.sale_id),
    })),
    (q.data?.money ?? []).map((m) => ({
      date: m.entry_date, amount: Number(m.amount), direction: m.direction,
      label: m.kind === "adjustment" ? `${t("adjustmentLabel")}${m.note ? ` · ${m.note}` : ""}`
        : m.direction === "in" ? `${t("paymentReceived")} ${paymentId(m.ref_no)}${m.reference ? ` · ${m.reference}` : ""}${m.sale_id ? ` (${t("atSale")})` : ""}`
        : `${t("refundPaid")} ${paymentId(m.ref_no)}`,
    })),
  ), [q.data, openingDue, t, qualities.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = limit ? st.rows.slice(-limit) : st.rows;
  const hidden = st.rows.length - rows.length;
  return (
    <Sheet minWidth={620}>
      <thead>
        <LetterRow cols={5} />
        <tr><th className="rn">#</th><th className="w-28">{t("date")}</th><th>{t("detail")}</th><th className="n w-28">{t("debitDr")}</th><th className="n w-28">{t("creditCr")}</th><th className="n w-32">{t("balanceReceivable")}</th></tr>
      </thead>
      <tbody>
        <tr><td className="rn" /><td /><td className="text-muted-foreground">{hidden > 0 ? `${t("broughtForward")} (${hidden} ${t("earlierEntries")})` : t("openingDue")}</td><td /><td />
          <td className="n num">{fmt(hidden > 0 ? rows[0]!.running - rows[0]!.amount : st.broughtForward)}</td></tr>
        {rows.map((r, i) => (
          <tr key={i}>
            <td className="rn">{hidden + i + 1}</td><td className="num">{fmtDate(r.date)}</td>
            <td>{r.ref?.startsWith("sale:") ? <Link href={`/sales/${r.ref.slice(5)}`} className="hover:underline">{r.label}</Link> : r.label}</td>
            <td className="n num">{r.amount > 0 ? fmt(r.amount) : ""}</td>
            <td className="n num text-success">{r.amount < 0 ? fmt(-r.amount) : ""}</td>
            <td className={`n num font-semibold ${r.running < 0 ? "text-success" : ""}`}>{fmt(Math.abs(r.running))}{r.running < 0 ? ` ${t("advShort")}` : ""}</td>
          </tr>
        ))}
        <tr className="total"><td className="rn" /><td colSpan={2}>{t("total")}</td><td className="n num">{fmt(st.debit)}</td><td className="n num">{fmt(st.credit)}</td>
          <td className="n num">{fmt(Math.abs(st.closing))}{st.closing < 0 ? ` ${t("advShort")}` : ""}</td></tr>
      </tbody>
    </Sheet>
  );
}

/** A customer's name that opens their ledger in a side panel — usable anywhere (sales, payments, customers, dashboard). */
export function CustomerLink({ id, name, className = "", children }: { id: string | null | undefined; name?: string | null; className?: string; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!id) return <span className={className}>{name ?? "—"}</span>;
  return (
    <>
      <button type="button" className={`text-start font-medium text-primary hover:underline ${className}`} onClick={() => setOpen(true)} title={name ?? undefined}>{children ?? name ?? "—"}</button>
      {open && <CustomerDrawer id={id} onClose={() => setOpen(false)} />}
    </>
  );
}

function CustomerDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const accounts = useCustomerAccounts();
  const c = (accounts.data ?? []).find((x) => x.party_id === id);
  const out = Number(c?.outstanding ?? 0);
  const phone = (c?.phone ?? "").replace(/\D/g, "");
  const wa = phone ? `https://wa.me/${phone.startsWith("0") ? `92${phone.slice(1)}` : phone}` : null;
  return (
    <Drawer open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle className="text-xl">{c?.name ?? "…"}</SheetTitle>
          {c && <div className="text-sm text-muted-foreground"><span className="num">{customerId(c.ref_no)}</span>{c.phone ? <> · <a href={`tel:${c.phone}`} className="num text-primary">{c.phone}</a></> : null}{c.address ? ` · ${c.address}` : ""}</div>}
        </SheetHeader>
        {c && (
          <div className="mt-4 space-y-3">
            <div className={`rounded-xl border-2 p-3 ${out > 0 ? "border-destructive/40 bg-destructive/5" : "border-success/40 bg-success/5"}`}>
              <div className="text-xs text-muted-foreground">{out < 0 ? t("advance") : t("balanceReceivable")}</div>
              <div className={`num text-3xl font-bold ${out > 0 ? "text-destructive" : "text-success"}`}>Rs {fmt(Math.abs(out))}</div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label={t("openingDue")} value={Number(c.opening_due)} money />
              <Stat label={t("purchases")} value={Number(c.purchases)} money sub={`${fmt(Number(c.bricks))} ${t("bricks")}`} />
              <Stat label={t("paymentsCol")} value={Number(c.payments)} money tone="good" />
              <Stat label={t("lastSale")} value={null} sub={c.last_sale ? fmtDate(c.last_sale) : "—"} />
            </div>
            <div className="flex flex-wrap gap-2 text-sm">
              <Link href={`/customers/${id}`} className="inline-flex h-9 items-center rounded-md bg-primary px-3 font-medium text-primary-foreground" onClick={onClose}>{t("openFullAccount")}</Link>
              <Link href={`/sales/new?customer=${id}`} className="inline-flex h-9 items-center rounded-md border px-3" onClick={onClose}>+ {t("newSale")}</Link>
              <Link href={`/sales/bill?customer=${id}`} className="inline-flex h-9 items-center rounded-md border px-3" onClick={onClose}>🧾 {t("invoiceGenerator")}</Link>
              {wa && <a href={wa} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center rounded-md border px-3">WhatsApp</a>}
            </div>
            <div className="space-y-1">
                <div className="text-sm font-semibold">{t("receivePayment")}</div>
                <Sheet minWidth={560}>
                  <thead><tr><th className="rn">#</th><th className="w-20" /><th className="w-32">{t("date")}</th><th>{t("customer")}</th><th className="n w-28">{t("amountRs")}</th><th className="w-24">{t("method")}</th><th className="w-24">{t("referenceNo")}</th><th className="w-28">{t("receivedBy")}</th><th>{t("note")}</th><th className="w-10" /></tr></thead>
                  <tbody><NewPaymentRow n={1} customers={accounts.data ?? []} fixedCustomer={id} onSaved={() => { qc.invalidateQueries(); }} /></tbody>
                </Sheet>
              </div>
            {!c.is_cash && <div className="space-y-1">
              <div className="text-sm font-semibold">{t("customerRatesTitle")}</div>
              <CustomerRates id={id} />
            </div>}
            <div className="space-y-1">
              <div className="text-sm font-semibold">{t("statementOfAccount")}</div>
              <CustomerStatement id={id} openingDue={Number(c.opening_due)} limit={25} />
            </div>
          </div>
        )}
      </SheetContent>
    </Drawer>
  );
}

/** A customer's own rates (one per brick type / roray item): edit in place; blank = no fixed rate. */
export function CustomerRates({ id }: { id: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const qualities = useQualities();
  const rates = useCustomerRates();
  const ledger = useCustomerLedger(id);
  const items = (qualities.data ?? []).filter((x) => x.is_active && (x.kind === "nakasi" || x.unit === "load"))
    .sort((a, b) => Number(a.unit === "load") - Number(b.unit === "load") || a.sort_order - b.sort_order);
  const last = (qid: string) => [...(ledger.data?.lines ?? [])].reverse().find((l) => l.quality_id === qid && Number(l.rate_per_1000) > 0);
  async function save(qid: string, raw: string) {
    const v = raw.trim() ? parseWhole(raw) : null;
    if (raw.trim() && (v == null || v <= 0)) return void toast.error(t("wholeNumbers"));
    try {
      if (await saveCustomerRates(id, [{ quality_id: qid, rate: v }], rates.data)) toast.success(t("saved"));
    } catch (e) { toast.error(errMsg(e)); }
    qc.invalidateQueries({ queryKey: ["customer-rates"] });
  }
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{t("customerRatesHelp")}</p>
      <Sheet minWidth={520} className="max-w-2xl">
        <thead><tr><th className="rn">#</th><th>{t("brickType")}</th><th className="n w-36">{t("theirRate")}</th><th className="w-24">{t("unit")}</th><th className="n w-44">{t("lastCharged")}</th></tr></thead>
        <tbody>
          {items.map((q, i) => {
            const r = savedRate(rates.data, id, q.id);
            const l = last(q.id);
            return (
              <tr key={q.id}>
                <td className="rn">{i + 1}</td>
                <td className="font-medium">{q.name_en}</td>
                <td className="c"><Cell numeric value={r ? String(r) : ""} placeholder={t("notSetYet")} label={`${t("theirRate")} ${q.name_en}`} onCommit={(v) => save(q.id, v)} /></td>
                <td className="text-xs text-muted-foreground">{q.unit === "load" ? t("perLoad") : t("per1000")}</td>
                <td className="n num text-xs text-muted-foreground">{l ? `${fmt(Number(l.rate_per_1000))} ${t("onDate")} ${fmtDate(l.entry_date)}` : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </Sheet>
    </div>
  );
}
