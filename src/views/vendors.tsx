"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { fmt, fmtDate, useT } from "@/lib/i18n";
import { canSell, isLoad, lineAmount, parseQty, parseWhole } from "@/lib/kiln-math";
import { deleteVia, errMsg, fetchAll, myId, today, useBrickTypes, useExpenseCategories, useRoray, useStock, useSupplierAccounts } from "@/lib/data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Empty, PageHeader, Stat } from "@/components/kit";
import { Cell, LetterRow, Sheet } from "@/components/sheet";
import { AgentStatement, NewAgentRow, Owed, PaymentsSheet, PurchasesSheet } from "@/views/fuel";
import { TypeOptions } from "@/views/sales-register";

type Agent = Tables<"supplier_accounts">;
const refreshKeys = ["supplier-accounts", "vendor", "purchases", "fuel-payments", "agent-statement", "vendor-sales", "finished-stock", "sale-lines", "transactions"];

/** Vendors (coal / wood / boora agents): one card each with what we owe, and a page per vendor. */
export default function VendorsPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const agentsQ = useSupplierAccounts();
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const all = agentsQ.data ?? [];
  const s = search.trim().toLowerCase();
  const shown = all.filter((a) => (showInactive || a.is_active) && (!s || (a.name ?? "").toLowerCase().includes(s) || (a.phone ?? "").includes(s)))
    .sort((a, b) => Number(b.balance) - Number(a.balance));
  const refresh = () => refreshKeys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const owed = all.reduce((x, a) => x + Math.max(0, Number(a.balance)), 0);

  return (
    <div className="space-y-4">
      <PageHeader title={t("vendors")} sub={t("vendorsHelp")} actions={<Link href="/fuel" className="inline-flex h-9 items-center rounded-md border bg-card px-3 text-sm">{t("fuelShort")} →</Link>} />
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label={t("owedToAgents")} value={owed} money tone="warn" />
        <Stat label={t("purchases")} value={all.reduce((x, a) => x + Number(a.purchases) + Number(a.fare_on_bill), 0)} money />
        <Stat label={t("paymentsCol")} value={all.reduce((x, a) => x + Number(a.payments), 0)} money tone="good" />
        <Stat label={t("bricksSoldTo")} value={all.reduce((x, a) => x + Number(a.bricks_sold), 0)} money />
      </div>

      <div className="no-print flex flex-wrap items-center gap-3">
        <Input className="h-9 max-w-xs" placeholder={t("search")} value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><Switch checked={showInactive} onCheckedChange={setShowInactive} />{t("showInactive")}</label>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((a) => (
          <div key={a.party_id} className={`rounded-xl border bg-card p-4 ${a.is_active ? "" : "opacity-60"}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <Link href={`/vendors/${a.party_id}`} className="text-lg font-bold hover:underline">{a.name}</Link>
                <div className="num text-sm text-muted-foreground">{a.phone ?? "—"}</div>
              </div>
              <div className="text-end">
                <div className="text-xs text-muted-foreground">{Number(a.balance) >= 0 ? t("weOweCol") : t("advance")}</div>
                <div className="num text-xl"><Owed value={Number(a.balance)} /></div>
              </div>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-0.5 text-sm">
              <dt className="text-muted-foreground">{t("matCoal")}</dt><dd className="num text-end">{fmt(Number(a.coal))}{Number(a.coal_trucks) ? <span className="text-xs text-muted-foreground"> · {fmt(Number(a.coal_trucks))} {t("trucks")}</span> : null}</dd>
              <dt className="text-muted-foreground">{t("matWood")} / {t("matBoora")}</dt><dd className="num text-end">{fmt(Number(a.wood))} / {fmt(Number(a.boora))}</dd>
              <dt className="text-muted-foreground">{t("fareOnBill")}</dt><dd className="num text-end">{fmt(Number(a.fare_on_bill))}</dd>
              <dt className="text-muted-foreground">{t("bricksSoldTo")}</dt><dd className="num text-end">− {fmt(Number(a.bricks_sold))}</dd>
              <dt className="text-muted-foreground">{t("paymentsCol")}</dt><dd className="num text-end">− {fmt(Number(a.payments))}</dd>
              <dt className="text-muted-foreground">{t("lastPurchase")}</dt><dd className="num text-end">{a.last_purchase ? fmtDate(a.last_purchase) : "—"}</dd>
            </dl>
            <div className="no-print mt-3 flex gap-2">
              <Link href={`/vendors/${a.party_id}`} className="inline-flex h-8 flex-1 items-center justify-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground">{t("openAccount")}</Link>
              <ConfirmButton size="sm" variant="outline" className="h-8" title={`${t("del")} ${a.name}`} confirmLabel={t("del")} description={`${a.name}: ${t("deletePartyHelp")}`}
                onConfirm={async () => { try { await deleteVia("delete_party", a.party_id!); toast.success(`${t("deleted")} — ${a.name}`); } catch (e) { toast.error(errMsg(e)); } refresh(); }}>×</ConfirmButton>
            </div>
          </div>
        ))}
      </div>
      {!agentsQ.isLoading && !shown.length && <Empty />}

      <div className="space-y-1">
        <div className="text-sm font-semibold">+ {t("addVendor")}</div>
        <Sheet minWidth={700} className="max-w-3xl">
          <thead><tr><th className="rn">#</th><th>{t("name")}</th><th className="w-32">{t("phone")}</th><th className="n w-28">{t("openingOwed")}</th><th colSpan={9} /><th className="w-16" /></tr></thead>
          <tbody><NewAgentRow n={all.length + 1} existing={all} onSaved={refresh} /></tbody>
        </Sheet>
      </div>
    </div>
  );
}

/** One vendor: details (editable), totals, and Purchases / Payments / Bricks sold / Statement — all add, edit and delete. */
export function VendorPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const agentsQ = useSupplierAccounts();
  const agents = agentsQ.data ?? [];
  const a = agents.find((x) => x.party_id === id);
  const cats = useExpenseCategories();
  const fuelCat = (cats.data ?? []).find((c) => /coal|fuel/i.test(c.name_en))?.id ?? null;
  const [tab, setTab] = useState<"purchases" | "payments" | "sales" | "statement">("purchases");
  const refresh = () => refreshKeys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  const dataQ = useQuery({
    queryKey: ["vendor", id],
    queryFn: async () => {
      const [party, pu, pa] = await Promise.all([
        supabase.from("parties").select("*").eq("id", id).single(),
        fetchAll<Tables<"purchases">>((x, y) => supabase.from("purchases").select("*").eq("supplier_id", id).is("deleted_at", null).order("entry_date").order("ref_no").range(x, y)),
        fetchAll<Tables<"transactions">>((x, y) => supabase.from("transactions").select("*").eq("party_id", id).is("deleted_at", null).neq("kind", "adjustment").neq("kind", "sale_receipt").order("entry_date").range(x, y)),
      ]);
      if (party.error) throw party.error;
      return { party: party.data, purchases: pu, payments: pa };
    },
  });
  async function save(patch: Partial<Tables<"parties">>) {
    const { error } = await supabase.from("parties").update(patch).eq("id", id);
    if (error) toast.error(/unique|duplicate/i.test(error.message) ? t("duplicateAgent") : error.message);
    refresh();
  }

  if (dataQ.error) return <div className="p-8 text-center text-destructive">{errMsg(dataQ.error)}</div>;
  const p = dataQ.data?.party;
  if (!p) return <div className="p-8 text-center text-muted-foreground">…</div>;
  const owed = Number(a?.balance ?? 0);

  return (
    <div className="space-y-3">
      <div className="no-print"><Link href="/vendors" className="text-sm text-primary hover:underline">← {t("vendors")}</Link></div>
      <div className="rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid flex-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="grid gap-1 text-xs text-muted-foreground">{t("name")}<Input key={p.name} className="h-9 text-base font-bold text-foreground" defaultValue={p.name} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== p.name) save({ name: v }); }} /></label>
            <label className="grid gap-1 text-xs text-muted-foreground">{t("phone")}<Input key={p.phone ?? ""} className="h-9 num text-foreground" defaultValue={p.phone ?? ""} onBlur={(e) => { const v = e.target.value.trim(); if (v !== (p.phone ?? "")) save({ phone: v || null }); }} /></label>
            <label className="grid gap-1 text-xs text-muted-foreground">{t("address")}<Input key={p.address ?? ""} className="h-9 text-foreground" defaultValue={p.address ?? ""} onBlur={(e) => { const v = e.target.value.trim(); if (v !== (p.address ?? "")) save({ address: v || null }); }} /></label>
            <label className="grid gap-1 text-xs text-muted-foreground">{t("openingOwed")}<Input key={String(p.opening_balance)} className="h-9 num text-foreground" inputMode="numeric" defaultValue={String(p.opening_balance)}
              onBlur={(e) => { const n = parseWhole(e.target.value, true); if (n != null && n !== Number(p.opening_balance)) save({ opening_balance: n }); }} /></label>
            <label className="grid gap-1 text-xs text-muted-foreground sm:col-span-2 lg:col-span-4">{t("note")}<Input key={p.notes ?? ""} className="h-9 text-foreground" defaultValue={p.notes ?? ""} onBlur={(e) => { const v = e.target.value.trim(); if (v !== (p.notes ?? "")) save({ notes: v || null }); }} /></label>
          </div>
          <div className="flex flex-col items-end gap-2">
            <div className="text-xs text-muted-foreground">{owed >= 0 ? t("weOweCol") : t("advance")}</div>
            <div className="num text-3xl"><Owed value={owed} /></div>
            <label className="flex items-center gap-2 text-sm"><Switch checked={p.is_active} onCheckedChange={(v) => save({ is_active: v })} />{p.is_active ? t("active") : t("inactive")}</label>
            <ConfirmButton variant="destructive" size="sm" confirmLabel={t("del")} description={`${p.name}: ${t("deletePartyHelp")}`}
              onConfirm={async () => { try { await deleteVia("delete_party", id); toast.success(`${t("deleted")} — ${p.name}`); refresh(); router.push("/vendors"); } catch (e) { toast.error(errMsg(e)); } }}>{t("del")}</ConfirmButton>
          </div>
        </div>
      </div>

      {a && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
          <Stat label={t("openingOwed")} value={Number(a.opening)} money />
          <Stat label={t("materialRs")} value={Number(a.purchases)} money sub={Number(a.coal_trucks) ? `${fmt(Number(a.coal_trucks))} ${t("coalTrucks").toLowerCase()}` : undefined} />
          <Stat label={t("fareOnBill")} value={Number(a.fare_on_bill)} money sub={Number(a.fare_by_us) ? `${t("fareWePaid")}: ${fmt(Number(a.fare_by_us))}` : undefined} />
          <Stat label={t("bricksSoldTo")} value={Number(a.bricks_sold)} money sub={`${fmt(Number(a.bricks_sold_qty))} ${t("bricks")}`} />
          <Stat label={t("paymentsCol")} value={Number(a.payments)} money tone="good" />
          <Stat label={t("weOweCol")} value={owed} money tone={owed > 0 ? "warn" : "good"} />
        </div>
      )}
      <p className="num text-xs text-muted-foreground">{t("vendorFormula")}</p>

      <div className="no-print flex flex-wrap gap-1 border-b">
        {(["purchases", "payments", "sales", "statement"] as const).map((k) => (
          <button key={k} onClick={() => setTab(k)} className={`-mb-px rounded-t-lg border px-4 py-2 text-sm font-semibold ${tab === k ? "border-b-card bg-card text-primary" : "border-transparent text-muted-foreground"}`}>
            {t(k === "purchases" ? "fuelPurchases" : k === "payments" ? "fuelPayments" : k === "sales" ? "bricksSoldTo" : "agentTabTitle")}
          </button>
        ))}
      </div>

      {tab === "purchases" && <PurchasesSheet rows={dataQ.data?.purchases ?? []} agents={agents} fixedAgent={id} onChange={refresh} />}
      {tab === "payments" && <PaymentsSheet rows={dataQ.data?.payments ?? []} agents={agents} fixedAgent={id} categoryId={fuelCat} onChange={refresh} />}
      {tab === "sales" && <VendorSales vendorId={id} onChange={refresh} />}
      {tab === "statement" && a && <AgentStatement agent={a} />}
    </div>
  );
}

/** Bricks sold to this vendor — set off against what we owe them. Add, edit (qty, rate, date) and delete. */
function VendorSales({ vendorId, onChange }: { vendorId: string; onChange: () => void }) {
  const { t } = useT();
  const types = useBrickTypes();
  const roray = useRoray();
  const stock = useStock();
  const items = [...(types.data ?? []), ...(roray.data ?? [])];
  const q = useQuery({
    queryKey: ["vendor-sales", vendorId],
    queryFn: () => fetchAll<Tables<"sale_lines">>((x, y) => supabase.from("sale_lines").select("*").eq("customer_id", vendorId).order("entry_date").order("invoice_no").range(x, y)),
  });
  const rows = q.data ?? [];
  const typeName = (qid: string | null) => items.find((x) => x.id === qid)?.name_en ?? "—";
  const left = (qid: string) => Number((stock.data ?? []).find((s) => s.quality_id === qid)?.balance ?? 0);
  async function updateItem(id: string, patch: Partial<Tables<"sale_items">>) {
    const { error } = await supabase.from("sale_items").update(patch).eq("id", id);
    if (error) toast.error(error.message);
    onChange();
  }
  async function voidSale(saleId: string) {
    const now = new Date().toISOString();
    await supabase.from("transactions").update({ deleted_at: now }).eq("sale_id", saleId).is("deleted_at", null);
    const { error } = await supabase.from("sales").update({ deleted_at: now }).eq("id", saleId);
    if (error) toast.error(error.message);
    onChange();
  }
  const total = rows.reduce((s, l) => s + Number(l.amount), 0);
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{t("vendorSalesHelp")}</p>
      <Sheet minWidth={820}>
        <thead>
          <LetterRow cols={7} />
          <tr><th className="rn">#</th><th className="w-36">{t("date")}</th><th className="w-44">{t("brickType")}</th><th className="n w-28">{t("qtyCol")}</th><th className="n w-28">{t("rateCol")}</th>
            <th className="n w-28">{t("amountRs")}</th><th>{t("note")}</th><th className="no-print w-10" /></tr>
        </thead>
        <tbody>
          {rows.map((l, i) => (
            <tr key={l.item_id}>
              <td className="rn">{i + 1}</td>
              <td className="c"><Cell type="date" value={l.entry_date!} onCommit={async (v) => { if (!v) return; const { error } = await supabase.from("sales").update({ entry_date: v }).eq("id", l.sale_id!); if (error) toast.error(error.message); onChange(); }} /></td>
              <td className="px-2">{typeName(l.quality_id)}{isLoad(l.unit) && <span className="ms-1 text-[10px] text-muted-foreground">({t("perLoad")})</span>}</td>
              <td className="c"><Cell numeric value={String(Number(l.quantity))} onCommit={(v) => { const n = parseQty(v, l.unit); if (n && n > 0) updateItem(l.item_id!, { quantity: n }); }} /></td>
              <td className="c"><Cell numeric value={String(Number(l.rate_per_1000))} onCommit={(v) => { const n = parseWhole(v || "0"); if (n != null && n >= 0) updateItem(l.item_id!, { rate_per_1000: n }); }} /></td>
              <td className="n num font-semibold">{fmt(Number(l.amount))}</td>
              <td className="c"><Cell value={l.note ?? ""} placeholder="—" onCommit={async (v) => { await supabase.from("sales").update({ note: v.trim() || null }).eq("id", l.sale_id!); onChange(); }} /></td>
              <td className="no-print px-1"><ConfirmButton size="sm" variant="outline" confirmLabel={t("del")} onConfirm={() => voidSale(l.sale_id!)}>×</ConfirmButton></td>
            </tr>
          ))}
          <NewVendorSaleRow n={rows.length + 1} vendorId={vendorId} types={types.data ?? []} roray={roray.data ?? []} left={left} onSaved={onChange} />
          <tr className="total"><td className="rn" /><td colSpan={4}>{t("total")}</td><td className="n num">{fmt(total)}</td><td colSpan={2} /></tr>
        </tbody>
      </Sheet>
    </div>
  );
}

function NewVendorSaleRow({ n, vendorId, types, roray, left, onSaved }: {
  n: number; vendorId: string; types: Tables<"qualities">[]; roray: Tables<"qualities">[]; left: (qid: string) => number; onSaved: () => void;
}) {
  const { t } = useT();
  const [f, setF] = useState({ date: today(), type: "", qty: "", rate: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [me, setMe] = useState("");
  useEffect(() => { myId().then(setMe).catch(() => {}); }, []);
  const byLoad = roray.some((x) => x.id === f.type);
  const qty = parseQty(f.qty, byLoad ? "load" : "thousand") ?? 0;
  const rate = parseWhole(f.rate) ?? 0;
  const over = !!f.type && !byLoad && qty > 0 && !canSell(left(f.type), qty);
  async function save() {
    if (!f.type || qty <= 0) return void toast.error(t("incompleteLine"));
    setBusy(true);
    try {
      const { error } = await supabase.rpc("create_sale", {
        _entry_date: f.date, _customer_id: vendorId, _vehicle_no: "", _driver_name: "", _discount: 0, _delivery: 0, _note: f.note,
        _items: [{ quality_id: f.type, quantity: qty, rate_per_1000: rate }], _paid: 0, _method: "cash", _handler: me || null,
      });
      if (error) throw error;
      toast.success(`${t("saved")} — Rs ${fmt(lineAmount(qty, rate, byLoad ? "load" : "thousand"))}`);
      if (over) toast.warning(t("stockOverWarn"));
      setF({ ...f, qty: "", note: "" });
      onSaved();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  const enter = (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); save(); } };
  return (
    <tr className="new no-print">
      <td className="rn">{n}</td>
      <td className="c"><input className="cell" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} aria-label={t("date")} /></td>
      <td className="c"><select className="cell" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} aria-label={t("brickType")}>
        <option value="">{t("brickType")}…</option><TypeOptions types={types} roray={roray} left={left} /></select></td>
      <td className={`c ${over ? "warn" : ""}`}><input className={`cell n num ${over ? "bad" : ""}`} inputMode={byLoad ? "decimal" : "numeric"} placeholder={byLoad ? t("loadsHint") : "0"} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} onKeyDown={enter} aria-label={t("quantityCol")} /></td>
      <td className="c"><input className="cell n num" inputMode="numeric" placeholder={byLoad ? t("perLoad") : t("rateLater")} value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} onKeyDown={enter} aria-label={t("rateCol")} /></td>
      <td className="n num font-semibold">{qty > 0 && rate > 0 ? fmt(lineAmount(qty, rate, byLoad ? "load" : "thousand")) : ""}</td>
      <td className="c"><input className="cell" placeholder={t("note")} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} onKeyDown={enter} /></td>
      <td className="px-1"><Button size="sm" className="h-7" disabled={busy || !f.type || qty <= 0} onClick={save}>{t("add")}</Button></td>
    </tr>
  );
}
