"use client"

import { ChevronRight } from "lucide-react"
import { useMemo, useState } from "react"

import { SearchInput, SelectFilter } from "@/components/common/filters"
import { InfoTip } from "@/components/common/info-tip"
import { Surface, SurfaceHeader } from "@/components/common/surface"
import { useData, useWorkspace } from "@/hooks/use-app"
import { visibleRateCards } from "@/lib/compass-agenda"
import { formatDateShort } from "@/lib/dates"
import { compassDemo } from "@/lib/demo-mode"
import { money, plural } from "@/lib/format"
import { CITIES, LOCATIONS, POSITIONS, supplier, termsOf } from "@/lib/reference"
import type { RateCard } from "@/lib/types"
import { cn } from "@/lib/utils"

/**
 * The live rate cards, nested so they stay readable at any scale: one row per market, its positions inside it, and each
 * agency's rate inside a position. Each level counts what's under it, so a market or position short on agencies shows.
 */

type PositionRow = { positionId: string; name: string; cards: RateCard[] }
type MarketRow = { cityId: string; name: string; positions: PositionRow[]; agencies: string[]; low?: number; high?: number }

const byBill = (a: RateCard, b: RateCard) => a.billRate - b.billRate

export function LiveRates() {
  const data = useData()
  const { ws } = useWorkspace()
  const [query, setQuery] = useState("")
  const [unitId, setUnitId] = useState("all")
  const unit = LOCATIONS.find((l) => l.id === unitId)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const toggle = (key: string) => setOpen((o) => (o.has(key) ? new Set([...o].filter((k) => k !== key)) : new Set([...o, key])))

  const markets = useMemo<MarketRow[]>(() => {
    const live = visibleRateCards(data, ws, unit)
    return CITIES.filter((c) => live.some((x) => x.cityId === c.id))
      .map((c) => {
        const here = live.filter((x) => x.cityId === c.id)
        const positions = POSITIONS.map((p) => ({ positionId: p.id, name: p.name, cards: here.filter((x) => x.positionId === p.id).sort(byBill) }))
          .filter((p) => !compassDemo || p.cards.length)
        const bills = here.map((x) => x.billRate)
        return {
          cityId: c.id,
          name: `${c.name}, ${c.state}`,
          positions,
          agencies: [...new Set(here.map((x) => x.supplierId))].sort(),
          low: bills.length ? Math.min(...bills) : undefined,
          high: bills.length ? Math.max(...bills) : undefined,
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [data, ws, unit])

  const q = query.trim().toLowerCase()
  const matches = (m: MarketRow) => m.positions.filter((p) => !q || p.name.toLowerCase().includes(q) || m.name.toLowerCase().includes(q))
  const shown = markets.filter((m) => matches(m).length)
  const agencies = new Set(markets.flatMap((m) => m.agencies)).size
  const positions = new Set(markets.flatMap((m) => m.positions.map((p) => p.positionId))).size

  return (
    <Surface elevated className="overflow-x-auto" data-tour="live-rates">
      <SurfaceHeader
        title="Live rate cards"
        description={`${plural(agencies, "agency", "agencies")} · ${plural(positions, "position")} · ${plural(markets.length, "market")}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {compassDemo && ws.kind === "compass" && (
              <SelectFilter
                label="Location"
                value={unit?.id ?? "all"}
                options={[
                  { value: "all", label: "All locations" },
                  ...LOCATIONS.map((l) => ({ value: l.id, label: l.name, hint: l.costCenter })),
                ]}
                onChange={(id) => {
                  setUnitId(id)
                  const target = LOCATIONS.find((l) => l.id === id)
                  setOpen(new Set(target ? [target.cityId] : []))
                }}
              />
            )}
            <SearchInput value={query} onChange={setQuery} placeholder="Search positions or markets" className="w-64" />
          </div>
        }
      />
      {unit && (
        <p className="px-5 pt-2 text-body-3 text-faded">
          {unit.costCenter} · Active market rates for agencies approved to staff {unit.name}.
        </p>
      )}
      <div className="mt-3 grid grid-cols-[minmax(200px,1fr)_120px_120px_180px_16px] gap-4 border-t border-border/70 px-5 py-2 text-caption-1 text-faded">
        <span>Market</span>
        <span>Positions</span>
        <span>Agencies</span>
        <span className="text-right">Bill rates</span>
        <span />
      </div>
      <ul className="flex flex-col">
        {shown.map((m) => {
          const expanded = open.has(m.cityId) || !!q
          return (
            <li key={m.cityId} className="border-t border-border/70" data-market={m.cityId}>
              <button
                type="button"
                onClick={() => toggle(m.cityId)}
                aria-expanded={expanded}
                className="group grid w-full grid-cols-[minmax(200px,1fr)_120px_120px_180px_16px] items-center gap-4 px-5 py-3.5 text-left text-body-3 transition-colors hover:bg-hover/50"
              >
                <span className="text-body-2 font-semibold">{m.name}</span>
                <span className="tabular">{m.positions.filter((p) => p.cards.length).length}</span>
                <span className="tabular">{m.agencies.length}</span>
                <span className="text-right tabular">{m.low !== undefined && m.high !== undefined ? `${money(m.low)}–${money(m.high)}` : "—"}</span>
                <ChevronRight className={cn("size-4 text-subtle transition-transform duration-150", expanded && "rotate-90")} />
              </button>
              {expanded && <Positions market={m} rows={matches(m)} open={open} toggle={toggle} />}
            </li>
          )
        })}
      </ul>
      {!shown.length && <p className="border-t border-border/70 px-5 py-4 text-body-3 text-faded">{unit && !markets.length ? "No active rates for this location." : "Nothing matches."}</p>}
    </Surface>
  )
}

function Positions({ market, rows, open, toggle }: { market: MarketRow; rows: PositionRow[]; open: Set<string>; toggle: (key: string) => void }) {
  return (
    <div className="mx-5 mb-4 overflow-hidden rounded-lg border border-border bg-page-faded/40">
      <div className="grid grid-cols-[minmax(180px,1fr)_100px_140px_120px_16px] gap-4 px-4 py-2 text-caption-1 text-faded">
        <span>Position</span>
        <span>Agencies</span>
        <span className="text-right">Lowest bill rate</span>
        <span className="text-right">Highest</span>
        <span />
      </div>
      <ul className="flex flex-col">
        {rows.map((p) => {
          const key = `${market.cityId}:${p.positionId}`
          const expanded = open.has(key)
          const low = p.cards[0]
          const high = p.cards.at(-1)
          return (
            <li key={p.positionId} className="border-t border-border/70" data-position={p.positionId}>
              <button
                type="button"
                disabled={!p.cards.length}
                onClick={() => toggle(key)}
                aria-expanded={expanded}
                className="grid w-full grid-cols-[minmax(180px,1fr)_100px_140px_120px_16px] items-center gap-4 px-4 py-2.5 text-left text-body-3 transition-colors enabled:hover:bg-hover/50"
              >
                <span className="font-medium">{p.name}</span>
                <span className="tabular">{p.cards.length}</span>
                <span className="text-right tabular">
                  {low ? <span className="font-semibold">{money(low.billRate)}</span> : "—"}
                </span>
                <span className="text-right text-faded tabular">{high && high !== low ? money(high.billRate) : "—"}</span>
                {p.cards.length ? <ChevronRight className={cn("size-4 text-subtle transition-transform duration-150", expanded && "rotate-90")} /> : <span />}
              </button>
              {expanded && <Agencies cards={p.cards} />}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function Agencies({ cards }: { cards: RateCard[] }) {
  const grid = compassDemo
    ? "grid-cols-[minmax(140px,1fr)_84px_68px_84px_60px_90px]"
    : "grid-cols-[minmax(160px,1fr)_100px_80px_100px_110px]"
  return (
    <div className="mx-4 mb-3 overflow-x-auto rounded-md border border-border bg-card">
      <div className={cn("grid items-center gap-4 px-3 py-1.5 text-caption-1 text-faded", grid)}>
        <span>Agency</span>
        <span className="text-right">Worker pay</span>
        <span className="text-right">Markup</span>
        <span className="text-right">Bill rate</span>
        {compassDemo && (
          <span className="flex items-center justify-end gap-1">
            VA <InfoTip label="Vendor allowance">The percentage of spend the agency returns to Compass at year end.</InfoTip>
          </span>
        )}
        <span className="text-right">Since</span>
      </div>
      {cards.map((c) => (
        <div key={c.id} className={cn("grid items-center gap-4 border-t border-border/70 px-3 py-2 text-body-3", grid)}>
          <span className="truncate font-medium">{supplier(c.supplierId).name}</span>
          <span className="text-right tabular">{money(c.proRate)}</span>
          <span className="text-right text-faded tabular">{c.markupPct}%</span>
          <span className="text-right font-semibold tabular">{money(c.billRate)}</span>
          {compassDemo && <span className="text-right tabular">{termsOf(c.supplierId).vaPct}%</span>}
          <span className="text-right text-caption-1 text-faded">{formatDateShort(c.effectiveFrom)}</span>
        </div>
      ))}
    </div>
  )
}
