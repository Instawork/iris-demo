import { minutesOf, paidHours, spanMinutes, weekEndISO, weekStartISO } from "@/lib/dates"
import { round2 } from "@/lib/format"
import type { BilledTimes, ClockRecord, DemoData, ExpenseKind, RoleMove, Timesheet, TimesheetAction, TimesheetChange, TimesheetStatus } from "@/lib/types"

/**
 * Timesheet rules shared by the server and the browser: paid hours, the four-hour minimum, overtime, and the checks
 * that run on every timesheet with the fix Iris proposes for each. The checks start from the anomalies Compass's
 * Fieldglass filing already refuses, then add the ones only an independent clock makes possible.
 */

export const OVERTIME_AFTER = 40
export const OVERTIME_RATE = 1.5
export const SENT_HOME_MINIMUM = 4

export const STATUS_LABEL: Record<TimesheetStatus, string> = {
  draft: "Draft",
  pending_approval: "Pending approval",
  approved: "Approved",
  rejected: "Rejected",
  invoiced: "Invoiced",
  removed: "Removed",
}

export const billedOf = (t: Pick<Timesheet, "clockIn" | "clockOut" | "breakMins" | "hours">): BilledTimes => ({
  clockIn: t.clockIn,
  clockOut: t.clockOut,
  breakMins: t.breakMins,
  hours: t.hours,
})

/** Paid hours for a set of times. A worker sent home early is paid at least four hours. */
export function hoursFor(clockIn: string | undefined, clockOut: string | undefined, breakMins: number, sentHome?: boolean) {
  if (!clockIn || !clockOut) return sentHome ? SENT_HOME_MINIMUM : 0
  const worked = paidHours(clockIn, clockOut, breakMins)
  return sentHome ? Math.max(worked, SENT_HOME_MINIMUM) : worked
}

export const clockHours = (clock?: ClockRecord) => (clock?.in && clock.out ? paidHours(clock.in, clock.out, clock.breakMins) : undefined)

export const scheduledHours = (t: Pick<Timesheet, "scheduledStart" | "scheduledEnd" | "scheduledBreakMins">) =>
  paidHours(t.scheduledStart, t.scheduledEnd, t.scheduledBreakMins)

export const laborAmount = (t: Pick<Timesheet, "hours" | "otHours" | "billRate">) =>
  round2((t.hours - t.otHours) * t.billRate + t.otHours * t.billRate * OVERTIME_RATE)

export const expensesOf = (t: Pick<Timesheet, "expenses">) => round2((t.expenses ?? []).reduce((s, e) => s + e.amount, 0))

export const EXPENSE_LABEL: Record<ExpenseKind, string> = { parking: "Parking", background_check: "Background check", other: "Other" }

export const EXPENSE_MAX = 500

export const EXPENSE_KINDS = Object.keys(EXPENSE_LABEL) as ExpenseKind[]

/** The id for the next expense on a timesheet, `skip` places further along when adding several at once. */
export const nextExpenseId = (t: Pick<Timesheet, "id" | "expenses">, skip = 0) =>
  `${t.id}-e${Math.max(0, ...(t.expenses ?? []).map((e) => Number(e.id.slice(e.id.lastIndexOf("-e") + 2)) || 0)) + 1 + skip}`

export const timesheetAmount = (t: Pick<Timesheet, "hours" | "otHours" | "billRate" | "tips" | "expenses">) => round2(laborAmount(t) + t.tips + expensesOf(t))

/** Billed hours past what Iris's own clock supports. Under a quarter hour is rounding, not a finding. */
export function hoursAboveClock(t: Pick<Timesheet, "hours" | "clock" | "sentHome" | "status">) {
  const c = t.clock
  if (!c?.in || !c.out || t.status === "removed") return 0
  const over = round2(t.hours - hoursFor(c.in, c.out, c.breakMins, t.sentHome))
  return over >= 0.25 ? over : 0
}

/** A draft billed exactly as Iris's clock shows, with nothing for the agency to fix: it can go for approval as it is. */
/** Flags the clock agrees with. They're the buyer's call at approval, not a reason for the agency to hold the draft. */
const BUYER_CHECKS: string[] = ["over_schedule", "no_break"]

/** A draft the agency can send as is: both punches billed, the same as Iris's clock wherever it has one, nothing to fix. */
export const readyToSubmit = (t: Timesheet, others: Timesheet[] = []) =>
  t.status === "draft" &&
  !!t.clockIn &&
  !!t.clockOut &&
  (!t.clock?.in || t.clockIn === t.clock.in) &&
  (!t.clock?.out || t.clockOut === t.clock.out) &&
  (!t.clock || t.breakMins === t.clock.breakMins) &&
  timesheetChecks(t, others).every((c) => BUYER_CHECKS.includes(c.id))

/** The agency has to act: complete and submit a draft, or fix a rejected one. */
export const withAgency = (t: Timesheet) => t.status === "draft" || t.status === "rejected"

export const canEditBilled = (t: Timesheet) => t.status === "draft" || t.status === "rejected"

/** Hours a venue can tip on: worked, sent by the agency, and not on an invoice already closed. */
export const tippable = (data: Pick<DemoData, "invoices">, t: Timesheet) =>
  t.status !== "removed" && !!t.clockIn && !!t.clockOut && !withAgency(t) && (!t.invoiceId || data.invoices.some((i) => i.id === t.invoiceId && i.status === "open"))

/** Hours a venue can add a cost to, like the crew's parking: the same ones it can tip on. */
export const canExpense = tippable

/** A bill rate can still change: the timesheet isn't removed, and it isn't on an invoice that has already been issued. */
export const rateOpen = (data: Pick<DemoData, "invoices">, t: Timesheet) =>
  t.status !== "removed" &&
  t.status !== "invoiced" &&
  (!t.invoiceId || data.invoices.some((i) => i.id === t.invoiceId && i.status === "open" && !(i.credits ?? []).some((c) => c.lineId === `${t.id}-l`)))

/** A work week closes the day after it ends; its approved hours then go on the agency's invoice for that week. */
export const weekClosed = (date: string, today: string) => weekEndISO(date) < today

export const change = (at: string, by: string, action: TimesheetAction, extra?: Omit<TimesheetChange, "at" | "by" | "action">): TimesheetChange => ({
  at,
  by,
  action,
  ...extra,
})

/* ------------------------------ Role changes ------------------------------ */

/** Strictly after `from` and before `to`, across midnight if the shift runs past it. */
const within = (from: string | undefined, to: string | undefined, at: string) => !!from && !!to && spanMinutes(from, at) > 0 && spanMinutes(from, at) < spanMinutes(from, to)

/** Whether a time falls inside a shift's scheduled hours. */
export const duringShift = (start: string, end: string, at: string) => within(start, end, at)

/** The part of a shift, split by role or not, that was being worked at a time. */
export const partAt = (parts: Timesheet[], at: string) =>
  parts.find((t) => {
    const [from, to] = splitSpan(t)
    return within(from, to, at)
  })

/** Where a split can fall: inside the billed times, else the clock, else the schedule. */
export function splitSpan(t: Timesheet): [string, string] {
  if (t.clockIn && t.clockOut) return [t.clockIn, t.clockOut]
  if (t.clock?.in && t.clock.out) return [t.clock.in, t.clock.out]
  return [t.scheduledStart, t.scheduledEnd]
}

/**
 * Splits a timesheet where the worker moved to another role: this part ends at the move, and a new timesheet for the
 * new role starts there at that role's rate. The clock and the schedule split at the same minute, so each part is
 * checked against its own share of them. The unpaid break stays with the longer part.
 */
export function splitForMove(t: Timesheet, move: RoleMove, newId: string, now: string, names: { from: string; to: string }): [Timesheet, Timesheet] | undefined {
  const [from, to] = splitSpan(t)
  if (!within(from, to, move.at)) return undefined
  const billed = !!(t.clockIn && t.clockOut)
  const clockSplits = !!t.clock && within(t.clock.in, t.clock.out, move.at)
  const scheduleSplits = within(t.scheduledStart, t.scheduledEnd, move.at)
  const breakFirst = spanMinutes(from, move.at) >= spanMinutes(move.at, to)
  const when = fmt(move.at)

  const firstBilled = billed ? { clockIn: t.clockIn, clockOut: move.at, breakMins: breakFirst ? t.breakMins : 0 } : { breakMins: t.breakMins }
  const first: Timesheet = {
    ...t,
    ...firstBilled,
    scheduledEnd: scheduleSplits ? move.at : t.scheduledEnd,
    scheduledBreakMins: breakFirst ? t.scheduledBreakMins : 0,
    clock: t.clock && clockSplits ? { ...t.clock, out: move.at, breakMins: breakFirst ? t.clock.breakMins : 0 } : t.clock,
    sentHome: undefined,
    hours: hoursFor(firstBilled.clockIn, firstBilled.clockOut, firstBilled.breakMins),
    movedTo: { timesheetId: newId, positionId: move.positionId, ...(move.departmentId ? { departmentId: move.departmentId } : {}), at: move.at },
    history: [...t.history, change(now, move.by, "moved", { note: `${names.to} from ${when}${move.note ? `. ${move.note}` : ""}` })],
  }
  const secondBilled = billed ? { clockIn: move.at, clockOut: t.clockOut, breakMins: breakFirst ? 0 : t.breakMins } : { breakMins: breakFirst ? 0 : t.breakMins }
  const second: Timesheet = {
    ...t,
    ...secondBilled,
    id: newId,
    positionId: move.positionId,
    departmentId: move.departmentId ?? t.departmentId,
    billRate: move.billRate,
    scheduledStart: scheduleSplits ? move.at : t.scheduledStart,
    scheduledBreakMins: breakFirst ? 0 : t.scheduledBreakMins,
    clock: t.clock && clockSplits ? { ...t.clock, in: move.at, breakMins: breakFirst ? 0 : t.clock.breakMins } : t.clock,
    hours: hoursFor(secondBilled.clockIn, secondBilled.clockOut, secondBilled.breakMins, t.sentHome),
    otHours: 0,
    tips: 0,
    movedFrom: { timesheetId: t.id, positionId: t.positionId, ...(t.departmentId ? { departmentId: t.departmentId } : {}), at: move.at },
    history: [change(now, move.by, "moved", { note: `Moved from ${names.from} at ${when}${move.note ? `. ${move.note}` : ""}` })],
  }
  return [first, second]
}

/* --------------------------------- Checks --------------------------------- */

export type CheckId = "missing_punch" | "zero" | "short" | "break_long" | "above_clock" | "early" | "over_schedule" | "no_break" | "overlap" | "above_card"

export interface Proposal extends BilledTimes {
  reason: string
}

export interface TimesheetCheck {
  id: CheckId
  label: string
  detail: string
  /** The billed times Iris proposes instead. Absent when only the agency can fix it. */
  proposal?: Proposal
}

const fmt = (hhmm: string) => {
  const m = minutesOf(hhmm)
  const h = Math.floor(m / 60) % 24
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, "0")}${h >= 12 ? "pm" : "am"}`
}

const proposal = (t: Timesheet, clockIn: string, clockOut: string, breakMins: number, reason: string): Proposal => ({
  clockIn,
  clockOut,
  breakMins,
  hours: hoursFor(clockIn, clockOut, breakMins, t.sentHome),
  reason,
})

const interval = (t: Timesheet) => {
  const start = minutesOf(t.clockIn!)
  return [start, start + spanMinutes(t.clockIn!, t.clockOut!)] as const
}

/**
 * Every check that applies to a timesheet's billed times, most important first. `others` are the worker's other
 * timesheets, used to catch the same person billed twice at once.
 */
export function timesheetChecks(t: Timesheet, others: Timesheet[] = []): TimesheetCheck[] {
  if (t.status === "removed") return []
  const checks: TimesheetCheck[] = []
  const clock = t.clock
  const clockComplete = !!clock?.in && !!clock.out
  const scheduled = scheduledHours(t)

  if (!t.clockIn || !t.clockOut) {
    const fromClock = !!(clock?.in || clock?.out)
    checks.push({
      id: "missing_punch",
      label: "Missing punch",
      detail: !t.clockIn && !t.clockOut ? "No clock-in or clock-out billed yet." : !t.clockOut ? "Clock-out is missing." : "Clock-in is missing.",
      proposal: proposal(
        t,
        t.clockIn ?? clock?.in ?? t.scheduledStart,
        t.clockOut ?? clock?.out ?? t.scheduledEnd,
        t.breakMins || clock?.breakMins || t.scheduledBreakMins,
        clockComplete ? "Billed from the clock" : fromClock ? "Missing time taken from the schedule" : "Billed to the schedule",
      ),
    })
    return checks
  }

  const span = spanMinutes(t.clockIn, t.clockOut)
  if (t.clockIn === t.clockOut) checks.push({ id: "zero", label: "Zero hours", detail: "Clock-in and clock-out are the same time." })
  else if (span < 10) checks.push({ id: "short", label: "Under 10 minutes", detail: `Billed for ${span} minutes.` })
  if (t.breakMins > 0 && t.breakMins >= span) checks.push({ id: "break_long", label: "Break as long as the shift", detail: `A ${t.breakMins}-minute break on a ${span}-minute shift.` })
  if (checks.length) return checks

  const onClock = clockHours(clock)
  if (clockComplete && onClock !== undefined && hoursAboveClock(t) > 0) {
    checks.push({
      id: "above_clock",
      label: "Billed above the clock",
      detail: `${t.hours} hrs billed, ${onClock} hrs on the clock (${fmt(clock!.in!)} to ${fmt(clock!.out!)}).`,
      proposal: proposal(t, clock!.in!, clock!.out!, clock!.breakMins, "Matched to the clock"),
    })
  }

  const early = minutesOf(t.scheduledStart) - minutesOf(t.clockIn)
  if (early > 15 && early < 180) {
    checks.push({
      id: "early",
      label: "Billed before the start",
      detail: `Billed from ${fmt(t.clockIn)}, ${early} minutes before the shift started.`,
      proposal: proposal(t, t.scheduledStart, t.clockOut, t.breakMins, "Billed from the scheduled start"),
    })
  }

  const over = round2(t.hours - scheduled)
  if (over >= 0.75 && !checks.some((c) => c.id === "above_clock")) {
    checks.push({
      id: "over_schedule",
      label: "Over schedule",
      detail: `${over} hrs more than the ${scheduled} hrs scheduled${clockComplete ? ", and the clock agrees" : ""}.`,
      proposal: proposal(t, t.scheduledStart, t.scheduledEnd, t.scheduledBreakMins, "Billed to the schedule"),
    })
  }

  if (t.breakMins === 0 && span >= 360 && t.scheduledBreakMins > 0 && !t.sentHome) {
    checks.push({
      id: "no_break",
      label: "No meal break",
      detail: `No unpaid break on a ${round2(span / 60)}-hour shift. ${t.scheduledBreakMins} minutes were scheduled.`,
      proposal: proposal(t, t.clockIn, t.clockOut, t.scheduledBreakMins, "Scheduled break deducted"),
    })
  }

  const [start, end] = interval(t)
  const clash = others.find((o) => {
    if (o.id === t.id || o.proId !== t.proId || o.date !== t.date || o.status === "removed" || !o.clockIn || !o.clockOut) return false
    const [s, e] = interval(o)
    return s < end && start < e
  })
  if (clash) {
    checks.push({
      id: "overlap",
      label: "Overlapping shift",
      detail: `Also billed ${fmt(clash.clockIn!)} to ${fmt(clash.clockOut!)} the same day on another shift.`,
    })
  }
  return checks
}

/** The fix Iris offers first: the clock beats the schedule, and either beats leaving it as billed. */
export const primaryProposal = (checks: TimesheetCheck[]) => checks.find((c) => c.proposal)?.proposal

/* -------------------------------- Overtime -------------------------------- */

export const overtimeKey = (t: Pick<Timesheet, "proId" | "supplierId" | "date">) => `${t.proId}|${t.supplierId}|${weekStartISO(t.date)}`

/**
 * Splits each worker's hours with one agency in a work week into straight time and overtime, in shift order. Only
 * the weeks in `keys` are recomputed when given. Invoiced timesheets keep the overtime they were invoiced with, and
 * unchanged timesheets keep their object so the change sync stays small.
 */
export function withOvertime(timesheets: Timesheet[], keys?: Set<string>): Timesheet[] {
  const weeks = new Map<string, Timesheet[]>()
  for (const t of timesheets) {
    if (t.status === "removed") continue
    const key = overtimeKey(t)
    if (keys && !keys.has(key)) continue
    weeks.set(key, [...(weeks.get(key) ?? []), t])
  }
  const ot = new Map<string, number>()
  for (const list of weeks.values()) {
    let total = 0
    const ordered = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.scheduledStart.localeCompare(b.scheduledStart) || a.id.localeCompare(b.id))
    for (const t of ordered) {
      const before = total
      total += t.hours
      ot.set(t.id, round2(Math.max(0, total - OVERTIME_AFTER) - Math.max(0, before - OVERTIME_AFTER)))
    }
  }
  return timesheets.map((t) => {
    if (t.status === "invoiced") return t
    const next = t.status === "removed" ? 0 : ot.get(t.id)
    return next === undefined || next === t.otHours ? t : { ...t, otHours: next }
  })
}

/** Each worker's share: the same amount each, or the pool by hours with the last cent on the longest shift. */
export function shareTips(sheets: Timesheet[], amount: number, each: boolean) {
  if (each) return sheets.map((t) => ({ timesheetId: t.id, tips: amount }))
  const hours = sheets.reduce((s, t) => s + t.hours, 0)
  if (!hours) return []
  const entries = sheets.map((t) => ({ timesheetId: t.id, tips: round2((amount * t.hours) / hours) }))
  const longest = sheets.reduce((a, b) => (b.hours > a.hours ? b : a))
  const short = round2(amount - entries.reduce((s, e) => s + e.tips, 0))
  return entries.map((e) => (e.timesheetId === longest.id ? { ...e, tips: round2(e.tips + short) } : e))
}
