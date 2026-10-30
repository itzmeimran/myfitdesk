"use client";

import { useState } from "react";
import { INVENTORY_ITEMS, INVENTORY_POINTS, SALE_ORDER, type DemoProduct } from "../content";
import { inr, useInterval, usePrefersReducedMotion } from "../hooks";
import { Reveal } from "./Reveal";
import { Section, SectionIntro } from "./primitives";

type Tab = "stats" | "detail";
type Sale = { id: number; index: number; name: string; price: number };

const TABS: { id: Tab; label: string }[] = [
  { id: "stats", label: "Statistics" },
  { id: "detail", label: "Product details" },
];
const WEEKDAYS = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];

/** Stock list that sells itself, alternating with a product-detail view; the tab auto-advances on a 6s timer. */
export function InventorySection() {
  const reduced = usePrefersReducedMotion();
  const [items, setItems] = useState<readonly DemoProduct[]>(INVENTORY_ITEMS);
  const [soldToday, setSoldToday] = useState(6240);
  const [sales, setSales] = useState(0);
  const [lastSale, setLastSale] = useState<Sale | null>(null);
  const [tab, setTab] = useState<Tab>("stats");
  const [detailIndex, setDetailIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useInterval(() => {
    const index = SALE_ORDER[sales % SALE_ORDER.length];
    const item = items[index];
    setItems((current) => current.map((p, i) => (i === index ? { ...p, qty: p.qty <= 1 ? p.max : p.qty - 1 } : p)));
    setSoldToday((total) => total + item.price);
    setSales((n) => n + 1);
    setLastSale({ id: sales + 1, index, name: item.name, price: item.price });
  }, 3600);

  function show(next: Tab) {
    setTab(next);
    if (next === "detail" && tab !== "detail") {
      setDetailIndex(lastSale ? lastSale.index : (detailIndex + 1) % items.length);
    }
  }

  const stockValue = items.reduce((sum, p) => sum + p.qty * p.cost, 0) + 142000;
  const lowCount = items.filter((p) => p.qty <= p.reorder).length;

  return (
    <Section id="inventory" labelledBy="inv-h" innerClassName="grid grid-cols-[repeat(auto-fit,minmax(min(100%,420px),1fr))] items-start gap-[clamp(40px,6vw,72px)]">
      <Reveal className="flex flex-col gap-7">
        <SectionIntro
          eyebrow="Inventory & store"
          titleId="inv-h"
          title="Sell at the desk. Stock updates itself."
          lead="Supplements, merchandise and accessories, billed to the member and counted off the shelf."
        />
        <ol className="flex flex-col">
          {INVENTORY_POINTS.map((point, i) => (
            <li key={point.title} className="flex gap-3.5 border-t border-line py-4">
              <span className="pt-0.5 text-xs tabular-nums text-mute3">{String(i + 1).padStart(2, "0")}</span>
              <div className="flex flex-col gap-1">
                <span className="text-[15.5px] font-bold">{point.title}</span>
                <span className="text-sm leading-relaxed text-mute text-pretty">{point.body}</span>
              </div>
            </li>
          ))}
        </ol>
      </Reveal>

      <Reveal delay={120}>
        <div
          aria-label="Inventory preview"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          // No hover on a touchscreen: a touch pauses the rotation so what is being read stays put.
          onTouchStart={() => setPaused(true)}
          className="flex flex-col overflow-hidden border-[1.5px] border-ink bg-white"
        >
          <div role="tablist" aria-label="Inventory view" className="grid grid-cols-2 border-b-[1.5px] border-ink">
            {TABS.map((t, i) => {
              const on = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => show(t.id)}
                  className={`relative min-h-12 cursor-pointer text-[11.5px] font-bold uppercase tracking-[0.12em] transition-colors duration-300 ${i ? "border-l-[1.5px] border-ink" : ""} ${on ? "bg-ink text-paper" : "bg-transparent text-ink"}`}
                >
                  {t.label}
                  {on && !reduced ? (
                    <span
                      key={tab}
                      onAnimationEnd={() => show(tab === "stats" ? "detail" : "stats")}
                      className="absolute bottom-0 left-0 h-0.5 animate-[lp-progress_6s_linear_both] bg-hi"
                      style={{ animationPlayState: paused ? "paused" : "running" }}
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          {tab === "stats" ? (
            <StatsPane items={items} lastSale={lastSale} stockValue={stockValue} lowCount={lowCount} soldToday={soldToday} />
          ) : (
            <DetailPane item={items[detailIndex % items.length]} />
          )}
        </div>
      </Reveal>
    </Section>
  );
}

function StatsPane({ items, lastSale, stockValue, lowCount, soldToday }: { items: readonly DemoProduct[]; lastSale: Sale | null; stockValue: number; lowCount: number; soldToday: number }) {
  const stats = [
    { label: "Stock value", value: "₹" + (stockValue / 100000).toFixed(2) + "L", tone: "" },
    { label: "Low stock", value: String(lowCount), tone: "text-accent" },
    { label: "Sold today", value: inr(soldToday), tone: "" },
  ];
  return (
    <div className="flex animate-[lp-swap_.55s_cubic-bezier(.2,.7,.2,1)_both] flex-col">
      <div className="grid grid-cols-3 border-b border-line">
        {stats.map((stat, i) => (
          <div key={stat.label} className={`flex min-w-0 flex-col gap-[3px] px-[18px] py-3.5 ${i ? "border-l border-line" : ""}`}>
            <span className={`font-display text-xl tracking-[-0.02em] ${stat.tone}`}>{stat.value}</span>
            <span className="text-[11.5px] text-mute2">{stat.label}</span>
          </div>
        ))}
      </div>
      <div
        key={lastSale?.id ?? 0}
        aria-live="polite"
        className={`flex items-center gap-2.5 bg-ink px-[18px] py-2.5 text-[13px] text-paper ${lastSale ? "animate-[lp-in_.45s_ease-out_both]" : ""}`}
      >
        <span className="h-1.5 w-1.5 flex-none rounded-full bg-hi" />
        {lastSale ? (
          <span className="min-w-0 flex-1">
            Sold <strong>{lastSale.name}</strong> · {inr(lastSale.price)}
          </span>
        ) : (
          <span className="flex-1">Waiting for the next sale…</span>
        )}
        <span className="text-xs text-mute3">{lastSale ? "just now" : ""}</span>
      </div>
      {items.map((item, i) => {
        const low = item.qty <= item.reorder;
        return (
          <div
            key={item.sku}
            className={`flex flex-col gap-2 border-b border-wash px-[18px] py-3 transition-colors duration-[600ms] ${lastSale?.index === i ? "bg-[#fbf6ee]" : "bg-white"}`}
          >
            <div className="flex items-center gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-px">
                <span className="text-sm font-bold">{item.name}</span>
                <span className="text-xs text-mute2">{item.cat} · {inr(item.price)}</span>
              </div>
              {low ? (
                <span className="border border-accent px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.08em] text-accent">Low stock</span>
              ) : null}
              <span className="w-14 text-right text-sm font-bold tabular-nums">{item.qty} left</span>
            </div>
            <div className="h-1 bg-wash">
              <div
                className={`h-1 transition-[width] duration-[600ms] ease-[cubic-bezier(.2,.7,.2,1)] ${low ? "bg-accent" : "bg-ink"}`}
                style={{ width: `${Math.max(4, (item.qty / item.max) * 100)}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function DetailPane({ item }: { item: DemoProduct }) {
  const low = item.qty <= item.reorder;
  const peak = Math.max(...item.week);
  const metrics = [
    { label: "In stock", value: `${item.qty} units`, tone: low ? "text-accent" : "" },
    { label: "Sold this month", value: `${item.month} units`, tone: "" },
    { label: "Reorder at", value: `${item.reorder} units`, tone: "" },
    { label: "Margin", value: `${Math.round((1 - item.cost / item.price) * 100)}%`, tone: "text-ok" },
  ];
  const specs = [["Pack size", item.unit], ["Supplier", item.supplier], ["Batch", item.batch], ["Best before", item.expiry]];
  return (
    <div className="flex animate-[lp-swap_.55s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-5 px-5 pt-[22px] pb-6">
      <div className="flex flex-wrap items-stretch gap-[18px]">
        <div
          aria-hidden
          className="flex h-[132px] w-[132px] flex-none items-center justify-center border border-line bg-paper font-display text-3xl text-mute3"
        >
          {item.name.split(" ").slice(0, 2).map((w) => w[0]).join("")}
        </div>
        <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-1.5">
          <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-mute2">{item.cat} · SKU {item.sku}</span>
          <span className="font-display text-[22px] leading-[1.1] tracking-[-0.02em]">{item.name}</span>
          <span className="text-[13.5px] text-mute">{item.brand} · {item.unit}</span>
          <div className="mt-auto flex items-baseline gap-2.5">
            <span className="font-display text-[26px] tracking-[-0.02em]">{inr(item.price)}</span>
            <span className="text-[13px] text-mute3 line-through">{inr(item.mrp)}</span>
            <span className="text-xs font-bold text-ok">{Math.round((1 - item.price / item.mrp) * 100)}% off MRP</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,110px),1fr))] border-y border-line">
        {metrics.map((metric, i) => (
          <div key={metric.label} style={{ animationDelay: `${0.12 + i * 0.07}s` }} className="flex animate-[lp-bump_.5s_ease-out_both] flex-col gap-[3px] py-3.5 pr-3">
            <span className="text-[11.5px] text-mute2">{metric.label}</span>
            <span className={`text-lg font-bold tabular-nums ${metric.tone}`}>{metric.value}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col">
        {specs.map(([key, value]) => (
          <div key={key} className="flex justify-between gap-4 border-b border-wash py-2 text-[13.5px]">
            <span className="text-mute2">{key}</span>
            <span className="text-right font-medium">{value}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2.5">
        <div className="flex justify-between gap-3 text-[12.5px]">
          <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-mute2">Sold · last 7 days</span>
          <span className="text-mute">{item.week.reduce((a, b) => a + b, 0)} units</span>
        </div>
        <div className="flex h-[72px] items-end gap-2">
          {item.week.map((value, i) => (
            <div
              key={WEEKDAYS[i]}
              style={{ height: `${Math.max(8, (value / peak) * 100)}%`, animationDelay: `${0.2 + i * 0.05}s` }}
              className={`flex-1 origin-bottom animate-[lp-grow_.6s_cubic-bezier(.2,.7,.2,1)_both] ${i === 6 ? "bg-accent" : "bg-ink"}`}
            />
          ))}
        </div>
        <div className="flex gap-2">
          {WEEKDAYS.map((day) => (
            <span key={day} className="flex-1 text-center text-[11px] text-mute3">{day}</span>
          ))}
        </div>
      </div>

      {low ? (
        <div className="flex animate-[lp-rise_.5s_ease-out_.4s_both] items-center gap-2.5 border-[1.5px] border-accent bg-tint px-3.5 py-3 text-[13.5px]">
          <span className="h-[7px] w-[7px] flex-none animate-[lp-pulse_1.4s_ease-in-out_infinite] rounded-full bg-accent" />
          <span className="flex-1">Running low. Reorder {item.max - item.qty} units from {item.supplier}.</span>
        </div>
      ) : null}
    </div>
  );
}
