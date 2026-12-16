"use client"

import { useSearchParams } from "next/navigation"
import { ArrowRightLeft, Check, Clock, Download, Receipt, ScanLine, Send, ShieldCheck, X } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { expenseDraft } from "@/components/agent/enter-expenses"
import { SupplierLogo } from "@/components/brand/org-avatar"
import { DataTable, type Column } from "@/components/common/data-table"
import { EmptyState } from "@/components/common/empty-state"
import { MultiSelectFilter, ResetFilters, SearchInput, SelectFilter } from "@/components/common/filters"
import { PageHeader } from "@/components/common/page-header"
import { PillTabs } from "@/components/common/pill-tabs"
import { ProAvatar } from "@/components/common/pro-avatar"
import { LaborFlags } from "@/components/timesheets/labor-flags"
import { ScanSheetDialog } from "@/components/timesheets/scan-sheet-dialog"
import { ChecksCell, HoursCell, TimesheetStatusBadge, shortRange, useTimesheetChecks } from "@/components/timesheets/timesheet-bits"
import { TimesheetSheet } from "@/components/timesheets/timesheet-sheet"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useData, useWorkspace } from "@/hooks/use-app"
import { downloadCsv, exportName, toCsv } from "@/lib/csv"
import { addDaysISO, formatDateShort, formatDay, todayISO, weekEndISO, weekStartISO } from "@/lib/dates"
import { compassDemo } from "@/lib/demo-mode"
import { fullName, money, plural, round2 } from "@/lib/format"
import { inScope } from "@/lib/metrics"
import { LOCATIONS, SUPPLIERS, location, position, supplier } from "@/lib/reference"
import { joinNames, useStore } from "@/lib/store"
import { EXPENSE_KINDS, EXPENSE_LABEL, EXPENSE_MAX, STATUS_LABEL, canExpense, expensesOf, readyToSubmit, timesheetAmount, tippable, withAgency } from "@/lib/timesheets"
import type { ExpenseKind, PersonaKind, Timesheet } from "@/lib/types"
import { cn } from "@/lib/utils"

type Quick = "needs_approval" | "flagged" | "to_submit" | "with_agency" | "pending" | "done" | "all"

const QUICK: Record<PersonaKind, Quick[]> = {
  buyer: ["needs_approval", "with_agency", "done", "all"],
  supplier: ["to_submit", "pending", "done", "all"],
  compass: ["all", "flagged", "pending", "with_agency", "done"],
}

/** Links and bookmarks from before the tabs were merged still land on the right one. */
const LEGACY: Record<PersonaKind, Record<string, Quick>> = {
  buyer: { flagged: "needs_approval", drafts: "with_agency", rejected: "with_agency", approved: "done", invoiced: "done" },
  supplier: { rejected: "to_submit", approved: "done", invoiced: "done" },
  compass: { drafts: "with_agency", rejected: "with_agency", approved: "done", invoiced: "done" },
}

const QUICK_LABEL: Record<PersonaKind, Record<Quick, string>> = {
  buyer: { needs_approval: "Needs approval", flagged: "Flagged", to_submit: "To submit", with_agency: "With the agency", pending: "Pending", done: "Done", all: "All" },
  supplier: { needs_approval: "Needs approval", flagged: "Flagged", to_submit: "To submit", with_agency: "With you", pending: "With the buyer", done: "Done", all: "All" },
  compass: { needs_approval: "Needs approval", flagged: "Flagged", to_submit: "To submit", with_agency: "With the agency", pending: "Awaiting approval", done: "Done", all: "All" },
}

const QUICK_TIP: Partial<Record<Quick, string>> = {
  needs_approval: "Submitted and waiting for your approval. Anything Iris flagged comes first.",
  flagged: "Waiting for approval, and Iris flagged it against the clock or the schedule",
  with_agency: "Drafts the agency hasn't submitted, and timesheets sent back with a reason",
  to_submit: "Drafts from finished shifts, and timesheets the buyer sent back",
  done: "Approved, or already on an invoice",
}

/** Tabs that hold one status don't need a status on every row. */
const MIXED: Quick[] = ["to_submit", "with_agency", "done", "all"]

const DESCRIPTION: Record<PersonaKind, string> = {
  buyer:
    "Every worker's hours, checked against Iris's clock before you approve. Approve the clean ones together; for the rest, Iris proposes a fix. The work week runs Saturday to Friday, and approved hours are invoiced when it closes.",
  supplier:
    "Iris drafts a timesheet for every finished shift from its own clock. Anything that needs a look is at the top: fix those, then submit the rest together.",
  compass: "Every timesheet in the program, with Iris's clock beside what each agency billed and the buyer's decision.",
}

const REJECT_REASONS = ["Hours above the clock", "Hours above the schedule", "Missing or wrong punch", "Didn't work this shift", "Other"]

function setParams(patch: Record<string, string | undefined>) {
  const next = new URLSearchParams(window.location.search)
  for (const [key, value] of Object.entries(patch)) {
    if (value) next.set(key, value)
    else next.delete(key)
  }
  const query = next.toString()
  window.history.replaceState(null, "", query ? `/timesheets?${query}` : "/timesheets")
}

const when = <T,>(show: boolean, column: Column<T>) => (show ? [column] : [])

/** A venue types a worker's tip right in the row. Enter, or clicking away, saves it. */
function TipCell({ t }: { t: Timesheet }) {
  const setTips = useStore((s) => s.setTips)
  const [draft, setDraft] = useState<string>()
  const save = async () => {
    if (draft === undefined) return
    const value = round2(Math.max(0, Number(draft) || 0))
    const saved = value !== t.tips && (await setTips([{ timesheetId: t.id, tips: value }]))
    setDraft(undefined)
    if (saved) toast.success(value ? `${money(value)} in tips added` : "Tips removed")
  }
  return (
    <input
      value={draft ?? (t.tips ? money(t.tips) : "")}
      placeholder="Add"
      inputMode="decimal"
      aria-label="Tips"
      data-tour="tip-input"
      data-owns-enter
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => {
        const input = e.currentTarget
        requestAnimationFrame(() => input.select())
      }}
      onChange={(e) => setDraft(e.target.value.replace(/[^\d.]/g, ""))}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        if (e.key === "Enter") void save()
        if (e.key === "Escape") setDraft(undefined)
      }}
      className="h-8 w-24 rounded-md border border-transparent bg-transparent px-2 text-right tabular outline-none placeholder:text-subtle hover:border-input focus:border-primary/60 focus:bg-background"
    />
  )
}

const newestFirst = (a: Timesheet, b: Timesheet) => b.date.localeCompare(a.date) || b.scheduledStart.localeCompare(a.scheduledStart)

const differsFromClock = (t: Timesheet) =>
  !!t.clock && !!(t.clockIn || t.clockOut) && (t.clock.in !== t.clockIn || t.clock.out !== t.clockOut || t.clock.breakMins !== t.breakMins)

export function TimesheetsPage() {
  const data = useData()
  const { ws, scope } = useWorkspace()
  const params = useSearchParams()
  const { approveTimesheets, rejectTimesheets, submitTimesheets } = useStore.getState()
  const kind = ws.kind
  const options = QUICK[kind]
  const asked = params.get("filter") ?? ""
  const quick = options.find((q) => q === asked) ?? LEGACY[kind][asked] ?? options[0]
  const shiftId = params.get("shift") ?? undefined
  const openId = params.get("ts") ?? undefined
  const week = params.get("week") ?? "all"

  const [query, setQuery] = useState("")
  const [locations, setLocations] = useState<string[]>([])
  const [agencies, setAgencies] = useState<string[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [rejecting, setRejecting] = useState<string[]>([])
  const [expensing, setExpensing] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [scanning, setScanning] = useState(false)

  const mine = useMemo(() => data.timesheets.filter((t) => inScope(scope, t)), [data.timesheets, scope])
  const checks = useTimesheetChecks(mine)
  const pros = useMemo(() => new Map(data.pros.map((p) => [p.id, p])), [data.pros])
  const codes = useMemo(() => new Map(data.groups.map((g) => [g.id, g.code])), [data.groups])
  const shift = shiftId ? data.groups.find((g) => g.id === shiftId) : undefined

  const weeks = useMemo(() => {
    const current = weekStartISO(todayISO())
    return Array.from({ length: 6 }, (_, i) => addDaysISO(current, -7 * i))
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return mine.filter((t) => {
      if (shiftId && t.groupId !== shiftId) return false
      if (week !== "all" && weekStartISO(t.date) !== week) return false
      if (locations.length && !locations.includes(t.locationId)) return false
      if (agencies.length && !agencies.includes(t.supplierId)) return false
      if (q) {
        const p = pros.get(t.proId)
        if (!`${p ? fullName(p) : ""} ${p?.code ?? ""} ${codes.get(t.groupId) ?? ""} ${location(t.locationId).name}`.toLowerCase().includes(q)) return false
      }
      return true
    })
  }, [mine, shiftId, week, locations, agencies, query, pros, codes])

  const isFlagged = (t: Timesheet) => (checks.get(t.id)?.length ?? 0) > 0
  const matches: Record<Quick, (t: Timesheet) => boolean> = {
    needs_approval: (t) => t.status === "pending_approval",
    flagged: (t) => t.status === "pending_approval" && isFlagged(t),
    to_submit: withAgency,
    with_agency: withAgency,
    pending: (t) => t.status === "pending_approval",
    done: (t) => t.status === "approved" || t.status === "invoiced",
    all: () => true,
  }
  const listed = filtered.filter(matches[quick])
  const readyIds = new Set(kind === "supplier" ? filtered.filter((t) => readyToSubmit(t, filtered.filter((o) => o.proId === t.proId))).map((t) => t.id) : [])
  const ready = filtered.filter((t) => readyIds.has(t.id))
  /** An agency's draft that isn't ready: it needs a look before it goes in. */
  const needsLook = (t: Timesheet) => withAgency(t) && !readyIds.has(t.id)
  const rows =
    quick === "needs_approval"
      ? [...listed].sort(newestFirst).sort((a, b) => Number(isFlagged(b)) - Number(isFlagged(a)))
      : quick === "to_submit"
        ? [...listed].sort(newestFirst).sort((a, b) => Number(needsLook(b)) - Number(needsLook(a)))
        : listed
  const clean = rows.filter((t) => t.status === "pending_approval" && !isFlagged(t))
  const approvable = (t: Timesheet) => t.status === "pending_approval" && !isFlagged(t)
  const selectable = (t: Timesheet) =>
    kind === "buyer" ? approvable(t) || canExpense(data, t) : kind === "supplier" ? withAgency(t) && !!t.clockIn && !!t.clockOut : false
  const chosen = rows.filter((t) => selected.has(t.id) && selectable(t))
  const toApprove = kind === "buyer" ? chosen.filter(approvable) : []
  const toExpense = kind === "buyer" ? chosen.filter((t) => canExpense(data, t)) : []

  const totals = (list: Timesheet[]) => ({
    hours: round2(list.reduce((s, t) => s + t.hours, 0)),
    ot: round2(list.reduce((s, t) => s + t.otHours, 0)),
    amount: round2(list.reduce((s, t) => s + timesheetAmount(t), 0)),
  })
  const sum = totals(rows)
  const tipped = useMemo(() => new Set(data.groups.filter((g) => g.badges.includes("TIPS")).map((g) => g.id)), [data.groups])
  /** Only shifts that take tips get a box to type one in. */
  const tipsOpen = (t: Timesheet) => tipped.has(t.groupId) && tippable(data, t)
  const tipsShown = kind !== "supplier" && rows.some((t) => t.tips > 0 || (kind === "buyer" && tipsOpen(t)))

  const hasFilters = !!query || locations.length + agencies.length > 0 || week !== "all"
  const resetFilters = () => {
    setQuery("")
    setLocations([])
    setAgencies([])
    setParams({ week: undefined })
  }

  const approveMany = async (ids: string[]) => {
    setBusy(true)
    const result = await approveTimesheets(ids)
    setBusy(false)
    setSelected(new Set())
    if (!result?.approved) return
    const open = result.open.length ? `This week's are on ${joinNames(result.open)}, issued Saturday.` : ""
    toast.success(`Approved ${plural(result.approved, "timesheet")}`, {
      description: result.invoices.length ? `Iris invoiced last week's hours on ${result.invoices.join(", ")}. ${open}`.trim() : open || "They go on each agency's invoice for the week.",
    })
  }

  const submitMany = async (ids: string[]) => {
    setBusy(true)
    const n = await submitTimesheets(ids)
    setBusy(false)
    setSelected(new Set())
    if (n) toast.success(`Submitted ${plural(n, "timesheet")}`, { description: "The buyer can approve them now." })
  }

  const columns: Column<Timesheet>[] = [
    {
      id: "worker",
      header: "Worker",
      sortValue: (t) => {
        const p = pros.get(t.proId)
        return p ? fullName(p) : ""
      },
      cell: (t) => {
        const p = pros.get(t.proId)
        return (
          <span className="flex items-center gap-2.5">
            {p && <ProAvatar pro={p} size="sm" />}
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-semibold">{p ? fullName(p) : "Unknown worker"}</span>
              {kind === "supplier" && <span className="text-caption-1 text-faded">{p?.code}</span>}
            </span>
          </span>
        )
      },
    },
    {
      id: "shift",
      header: "Shift",
      sortValue: (t) => `${t.date} ${t.scheduledStart}`,
      cell: (t) => (
        <span className="flex max-w-[220px] min-w-0 flex-col">
          <span className="truncate">
            {position(t.positionId).name} · {location(t.locationId).name}
          </span>
          <span className="text-caption-1 text-faded">
            {formatDay(t.date)} · {shortRange(t.scheduledStart, t.scheduledEnd)}
          </span>
          {(t.movedFrom || t.movedTo) && (
            <span className="inline-flex items-center gap-1 text-caption-1 font-medium text-primary">
              <ArrowRightLeft className="size-3 shrink-0" />
              <span className="truncate">{t.movedFrom ? `Moved from ${position(t.movedFrom.positionId).name}` : `Then ${position(t.movedTo!.positionId).name}`}</span>
            </span>
          )}
        </span>
      ),
    },
    {
      id: "billed",
      header: "Billed",
      info: "What the agency billed, which approval and the invoice use. Iris's own clock, from the agency's app or the worker's check-in, shows underneath when it doesn't match.",
      cell: (t) => {
        const off = differsFromClock(t)
        const flagged = checks.get(t.id)?.some((c) => c.id === "above_clock" || c.id === "early" || c.id === "over_schedule")
        if (!t.clockIn && !t.clockOut)
          return (
            <span className="flex flex-col">
              <span className="text-faded">Not billed yet</span>
              {t.clock && <span className="text-caption-1 text-faded tabular">Clock {shortRange(t.clock.in, t.clock.out)}</span>}
            </span>
          )
        return (
          <span className="flex flex-col">
            <span className={cn("tabular", (flagged || off) && "font-semibold text-warning-fg")}>{shortRange(t.clockIn, t.clockOut)}</span>
            {off && t.clock ? (
              <span className="text-caption-1 font-medium text-critical-fg tabular">
                Clock {shortRange(t.clock.in, t.clock.out)}
                {t.clock.breakMins !== t.breakMins ? `, ${t.clock.breakMins ? `${t.clock.breakMins} min break` : "no break"}` : ""}
              </span>
            ) : (
              <span className="text-caption-1 text-faded">{!t.clock ? "No clock record" : t.breakMins ? `${t.breakMins} min break` : "No break"}</span>
            )}
          </span>
        )
      },
    },
    { id: "hours", header: "Hours", align: "right", sortValue: (t) => t.hours, cell: (t) => <HoursCell t={t} /> },
    ...when<Timesheet>(tipsShown, {
      id: "tips",
      header: "Tips",
      align: "right",
      info: "Tips pass straight to the worker, with no markup. Type one in, or ask Iris to split a pool.",
      sortValue: (t) => t.tips,
      cell: (t) => (kind === "buyer" && tipsOpen(t) ? <TipCell t={t} /> : t.tips ? <span className="tabular">{money(t.tips)}</span> : null),
    }),
    {
      id: "amount",
      header: "Amount",
      align: "right",
      sortValue: (t) => timesheetAmount(t),
      cell: (t) => (
        <>
          <span className="font-medium tabular">{money(timesheetAmount(t))}</span>
          {compassDemo && kind === "buyer" && !!t.expenses?.length && (
            <span className="block text-caption-1 text-faded tabular">
              Incl. {money(expensesOf(t))} {t.expenses.length === 1 ? EXPENSE_LABEL[t.expenses[0].kind].toLowerCase() : "expenses"}
            </span>
          )}
        </>
      ),
    },
    {
      id: "checks",
      header: "Iris check",
      sortValue: (t) => checks.get(t.id)?.length ?? 0,
      cell: (t) => (t.status === "invoiced" || t.status === "removed" ? null : <ChecksCell checks={checks.get(t.id) ?? []} />),
    },
    ...when<Timesheet>(MIXED.includes(quick), {
      id: "status",
      header: "Status",
      sortValue: (t) => STATUS_LABEL[t.status],
      cell: (t) => <TimesheetStatusBadge t={t} kind={kind} size="sm" />,
    }),
  ]

  const exportCsv = () =>
    downloadCsv(
      exportName("timesheets"),
      toCsv(
        rows.map((t) => {
          const p = pros.get(t.proId)
          return {
            timesheet_id: t.id,
            shift_group_id: codes.get(t.groupId) ?? "",
            pro_id: p?.code ?? "",
            pro_name: p ? fullName(p) : "",
            agency: supplier(t.supplierId).name,
            location: location(t.locationId).name,
            position: position(t.positionId).name,
            date: t.date,
            week_start: weekStartISO(t.date),
            scheduled_start: t.scheduledStart,
            scheduled_end: t.scheduledEnd,
            clock_in: t.clock?.in ?? "",
            clock_out: t.clock?.out ?? "",
            billed_in: t.clockIn ?? "",
            billed_out: t.clockOut ?? "",
            break_minutes: t.breakMins,
            hours: t.hours,
            overtime_hours: t.otHours,
            bill_rate: t.billRate,
            tips: t.tips,
            expenses: expensesOf(t),
            amount: timesheetAmount(t).toFixed(2),
            iris_checks: (checks.get(t.id) ?? []).map((c) => c.label).join("; "),
            status: STATUS_LABEL[t.status],
          }
        }),
      ),
    )

  const emptyText: Record<Quick, string> = {
    needs_approval: "Nothing waiting for your approval.",
    flagged: "Nothing flagged. Every pending timesheet matches the clock and the schedule.",
    to_submit: "Nothing to submit. Drafts appear here when your workers' shifts end.",
    with_agency: "Every agency has submitted its hours.",
    pending: "Nothing waiting for approval.",
    done: "Nothing approved in this view yet.",
    all: "No timesheets in this view.",
  }

  return (
    <>
      <PageHeader
        className="pt-4"
        title="Timesheets"
        description={DESCRIPTION[kind]}
        actions={
          <>
            {!compassDemo && kind === "supplier" && ws.supplierId && (
              <Button variant="outline" className="h-9 gap-1.5 rounded-lg text-body-3" onClick={() => setScanning(true)} data-tour="scan-sheet-open">
                <ScanLine className="size-4" /> Scan a sign-in sheet
              </Button>
            )}
            {kind === "supplier" && ready.length > 0 && (
              <Button className="h-9 gap-1.5 rounded-lg text-body-3 font-semibold" disabled={busy} onClick={() => submitMany(ready.map((t) => t.id))} data-tour="submit-ready">
                <Send className="size-4" /> Submit {plural(ready.length, "ready timesheet")}
              </Button>
            )}
            {kind === "buyer" && quick === "needs_approval" && clean.length > 0 && (
              <Button className="h-9 gap-1.5 rounded-lg text-body-3 font-semibold" disabled={busy} onClick={() => approveMany(clean.map((t) => t.id))} data-tour="approve-clean">
                <Check className="size-4" /> Approve {plural(clean.length, "clean timesheet")}
              </Button>
            )}
            <Button variant="ghost" className="h-9 gap-1.5 rounded-lg text-body-3" disabled={!rows.length} onClick={exportCsv}>
              <Download className="size-4" /> Download CSV
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-4">
        {kind === "buyer" && ws.buyerId && !shiftId && <LaborFlags buyerId={ws.buyerId} onOpen={(id) => setParams({ ts: id })} />}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PillTabs
            size="sm"
            value={quick}
            onChange={(v) => {
              setSelected(new Set())
              setParams({ filter: v === options[0] ? undefined : v })
            }}
            items={options.map((q) => ({
              value: q,
              label: QUICK_LABEL[kind][q],
              count: q === "all" || q === "done" ? undefined : filtered.filter(matches[q]).length,
              tooltip: QUICK_TIP[q],
            }))}
          />
          <span className="text-body-3 text-faded">
            <span className="font-bold text-foreground tabular">{sum.hours.toLocaleString()}</span> hrs
            {sum.ot > 0 && <span className="text-warning-fg"> ({sum.ot.toLocaleString()} OT)</span>} · <span className="font-bold text-foreground tabular">{money(sum.amount)}</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SearchInput value={query} onChange={setQuery} placeholder="Search workers or shifts" className="w-56" />
          <SelectFilter
            label="Week"
            value={week}
            onChange={(v) => setParams({ week: v === "all" ? undefined : v })}
            options={[
              { value: "all", label: "All weeks" },
              ...weeks.map((w, i) => ({ value: w, label: `${formatDateShort(w)} – ${formatDateShort(weekEndISO(w))}`, hint: i === 0 ? "This week" : i === 1 ? "Last week" : undefined })),
            ]}
          />
          {kind !== "supplier" && (
            <MultiSelectFilter
              label="Locations"
              options={LOCATIONS.filter((l) => kind === "compass" || l.buyerId === ws.buyerId).map((l) => ({ value: l.id, label: l.name }))}
              value={locations}
              onChange={setLocations}
            />
          )}
          {kind !== "supplier" && (
            <MultiSelectFilter
              label="Agencies"
              options={SUPPLIERS.map((s) => ({ value: s.id, label: s.name, icon: <SupplierLogo supplierId={s.id} size="xs" /> }))}
              value={agencies}
              onChange={setAgencies}
            />
          )}
          {shift && (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground/[0.03] px-2.5 text-body-3">
              <Clock className="size-3.5 text-faded" /> {shift.code} · {position(shift.positionId).name}, {formatDay(shift.date)}
              <button type="button" onClick={() => setParams({ shift: undefined })} className="text-subtle hover:text-foreground" aria-label="Show every shift">
                <X className="size-3.5" />
              </button>
            </span>
          )}
          <ResetFilters show={hasFilters} onClick={resetFilters} />
        </div>

        <DataTable
          key={quick}
          rows={rows}
          columns={columns}
          getRowId={(t) => t.id}
          selectable={kind !== "compass"}
          isSelectable={selectable}
          selected={selected}
          onSelectedChange={setSelected}
          onRowClick={(t) => setParams({ ts: t.id })}
          rowClassName={(t) =>
            checks.get(t.id)?.some((c) => c.id === "above_clock") && t.status === "pending_approval" ? "tour-flagged" : kind === "supplier" && needsLook(t) ? "bg-warning-faded/40" : undefined
          }
          initialSort={quick === "needs_approval" || (quick === "to_submit" && kind === "supplier") ? undefined : { id: "shift", dir: "desc" }}
          pageSize={25}
          empty={
            <EmptyState
              icon={quick === "flagged" || quick === "needs_approval" ? ShieldCheck : Clock}
              title={hasFilters || shift ? "No timesheets" : "All caught up"}
              description={hasFilters || shift ? "Nothing matches these filters." : emptyText[quick]}
              actions={
                hasFilters || shift ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      resetFilters()
                      setParams({ shift: undefined, week: undefined })
                    }}
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          }
        />
      </div>

      <AnimatePresence>
        {chosen.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.15 }}
            className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-xl bg-foreground px-4 py-2.5 text-background shadow-overlay"
          >
            <span className="text-body-3 font-semibold">
              {chosen.length} selected · {totals(chosen).hours} hrs · {money(totals(chosen).amount)}
            </span>
            {kind === "buyer" && (
              <>
                {toExpense.length > 0 && (
                  <Button size="sm" className="h-8 gap-1.5 rounded-lg bg-background text-foreground hover:bg-background/90" disabled={busy} onClick={() => setExpensing(toExpense.map((t) => t.id))} data-tour="bulk-expense">
                    <Receipt className="size-4" /> Add expense
                  </Button>
                )}
                {toApprove.length > 0 && (
                  <>
                    <Button size="sm" className="h-8 gap-1.5 rounded-lg bg-background text-foreground hover:bg-background/90" disabled={busy} onClick={() => approveMany(toApprove.map((t) => t.id))}>
                      <Check className="size-4" /> Approve {toApprove.length}
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8 rounded-lg text-background hover:bg-background/10 hover:text-background" onClick={() => setRejecting(toApprove.map((t) => t.id))}>
                      Reject
                    </Button>
                  </>
                )}
              </>
            )}
            {kind === "supplier" && (
              <Button size="sm" className="h-8 gap-1.5 rounded-lg bg-background text-foreground hover:bg-background/90" disabled={busy} onClick={() => submitMany(chosen.map((t) => t.id))}>
                <Send className="size-4" /> Submit {chosen.length}
              </Button>
            )}
            <button type="button" onClick={() => setSelected(new Set())} className="rounded-md p-1 text-background/70 hover:bg-background/10 hover:text-background" aria-label="Clear selection">
              <X className="size-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <RejectDialog
        ids={rejecting}
        onOpenChange={(o) => !o && setRejecting([])}
        onReject={async (reason, note) => {
          const n = await rejectTimesheets(rejecting, reason, note)
          setRejecting([])
          setSelected(new Set())
          if (n) toast(`Sent ${plural(n, "timesheet")} back`, { description: `${reason}. The agencies will fix and resubmit them.` })
        }}
      />
      <ExpenseDialog
        key={expensing.join()}
        ids={expensing}
        onOpenChange={(o) => !o && setExpensing([])}
        onAdd={async (kind, amount, note) => {
          const n = await useStore.getState().addExpenses(expensing, kind, amount, note)
          setExpensing([])
          setSelected(new Set())
          if (n) toast.success(`Added ${money(amount)} ${EXPENSE_LABEL[kind].toLowerCase()} to ${plural(n, "timesheet")}`, { description: `${money(round2(amount * n))} at cost. It bills with the hours.` })
        }}
      />
      <TimesheetSheet id={openId} onOpenChange={(o) => !o && setParams({ ts: undefined })} />
      {!compassDemo && ws.supplierId && <ScanSheetDialog supplierId={ws.supplierId} open={scanning} onOpenChange={setScanning} />}
    </>
  )
}

function RejectDialog({ ids, onOpenChange, onReject }: { ids: string[]; onOpenChange: (open: boolean) => void; onReject: (reason: string, note?: string) => Promise<void> }) {
  const [reason, setReason] = useState(REJECT_REASONS[1])
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  return (
    <Dialog
      open={ids.length > 0}
      onOpenChange={(o) => {
        if (!o) setNote("")
        onOpenChange(o)
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reject {plural(ids.length, "timesheet")}</DialogTitle>
          <DialogDescription>They go back to the agency with your reason. Nothing is invoiced until they&apos;re fixed and approved.</DialogDescription>
        </DialogHeader>
        <Select value={reason} onValueChange={setReason}>
          <SelectTrigger className="h-10 w-full rounded-lg">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {REJECT_REASONS.map((r) => (
              <SelectItem key={r} value={r}>
                {r}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note for the agency" className="min-h-20 rounded-lg text-body-3" />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            className="bg-critical hover:bg-critical/90"
            disabled={busy || (reason === "Other" && !note.trim())}
            onClick={async () => {
              setBusy(true)
              await onReject(reason, note.trim() || undefined)
              setBusy(false)
              setNote("")
            }}
          >
            Reject
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** One expense for every selected timesheet: the same kind and amount on each, billed at cost with the hours. */
function ExpenseDialog({ ids, onOpenChange, onAdd }: { ids: string[]; onOpenChange: (open: boolean) => void; onAdd: (kind: ExpenseKind, amount: number, note?: string) => Promise<void> }) {
  const [draft] = useState(() => (ids.length ? expenseDraft() : undefined))
  const [kind, setKind] = useState<ExpenseKind>(draft?.kind ?? "parking")
  const [amount, setAmount] = useState("")
  const [note, setNote] = useState(draft?.note ?? "")
  const [busy, setBusy] = useState(false)
  const value = round2(Number(amount) || 0)
  return (
    <Dialog open={ids.length > 0} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-tour="bulk-expense-dialog">
        <DialogHeader>
          <DialogTitle>Add an expense to {plural(ids.length, "timesheet")}</DialogTitle>
          <DialogDescription>The same amount on each, billed at cost with the hours.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[1fr_8rem] gap-2">
          <Select value={kind} onValueChange={(v) => setKind(v as ExpenseKind)}>
            <SelectTrigger className="h-10 w-full rounded-lg">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EXPENSE_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {EXPENSE_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="relative">
            <span className="absolute top-1/2 left-3 -translate-y-1/2 text-body-3 text-faded">$</span>
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
              className="h-10 w-full rounded-lg border border-input bg-background pr-3 pl-7 text-body-3 font-semibold tabular outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
              placeholder="0.00"
              aria-label="Amount"
              data-tour="bulk-expense-amount"
            />
          </span>
        </div>
        {kind === "other" && <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What it was for" className="min-h-14 rounded-lg text-body-3" />}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            data-tour="bulk-expense-save"
            disabled={busy || value <= 0 || value > EXPENSE_MAX || (kind === "other" && !note.trim())}
            onClick={async () => {
              setBusy(true)
              await onAdd(kind, value, note.trim() || undefined)
              setBusy(false)
            }}
          >
            {value > 0 ? `Add ${money(value)} to each` : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
