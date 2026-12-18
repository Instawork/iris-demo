import { canWork } from "@/lib/compliance"
import { eligiblePros, notifiedSuppliers } from "@/lib/domain/core"
import { approvalChecks, filledCount, groupPhase, isOpenTo } from "@/lib/metrics"
import { POSITIONS, location } from "@/lib/reference"
import { tippable } from "@/lib/timesheets"
import type { DemoData, Location, Workspace } from "@/lib/types"

/** A location uses the same approved suppliers and market cards as a real order, not a second pricing table. */
export function visibleRateCards(data: DemoData, ws: Workspace, unit?: Location) {
  if (ws.kind === "supplier") return data.rateCards.filter((c) => c.supplierId === ws.supplierId && c.status === "active")
  if (ws.kind !== "compass") return []
  if (!unit) return data.rateCards.filter((c) => c.status === "active")
  const roles = unit.positionIds ?? POSITIONS.map((p) => p.id)
  return roles.flatMap((role) => notifiedSuppliers(data, unit.buyerId, unit.cityId, role).map(({ card }) => card))
}

const documents = "/professionals?filter=not_compliant"
const metroWorker = (data: DemoData, name: string) =>
  data.pros.find((p) => p.supplierId === "metro" && `${p.firstName} ${p.lastName}` === name)

const profile = (name: string) => (data: DemoData) => {
  const worker = metroWorker(data, name)
  return worker ? `${documents}&pro=${worker.id}` : documents
}

/** The hours and rate change during review. Follow the same record even after approval. */
export function concertSheet(data: DemoData) {
  const worker = data.pros.find((p) => p.supplierId === "harbor" && p.firstName === "Ana" && p.lastName === "Castillo")
  return data.timesheets.find(
    (t) => t.proId === worker?.id && t.buyerId === "levy-chi" && t.locationId === "loc-wla" && t.positionId === "bartender" &&
      t.clock?.in === "16:00" && t.clock.out === "00:30" && t.status !== "removed",
  )
}

function concertTimesheet(data: DemoData) {
  const sheet = concertSheet(data)
  if (!sheet) return "/timesheets"
  const done = sheet.status === "approved" || sheet.status === "invoiced"
  return `/timesheets?${done ? "filter=done&" : ""}ts=${sheet.id}`
}

/** Keep the same crew on screen after parking or a tip changes the total. */
function crewTimesheets(data: DemoData) {
  const game = data.groups.find((g) => g.buyerId === "levy-chi" && g.locationId === "loc-nsb" && g.eventName === "Night game" && g.positionId === "bartender")
  const sheets = game && data.timesheets.filter((t) => t.groupId === game.id && tippable(data, t))
  if (!game || !sheets?.length || !game.badges.includes("TIPS")) return "/timesheets"
  const pending = sheets.every((t) => t.status === "pending_approval" && !approvalChecks(data, t).length)
  return `/timesheets?shift=${game.id}${pending ? "" : "&filter=all"}`
}

/** Show the same expired card in the assignment picker and the worker's documents. */
function complianceHref(data: DemoData) {
  const worker = metroWorker(data, "Keisha Washington")
  if (!worker) return documents
  const shifts = data.groups
    .filter((g) => isOpenTo(g, "metro") && groupPhase(g) === "upcoming" && filledCount(g) < g.slots.length)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
  for (const g of shifts) {
    if (worker.cityId !== location(g.locationId).cityId || !worker.positionIds.includes(g.positionId) || g.slots.some((s) => s.proId === worker.id)) continue
    const check = canWork(worker, g.positionId, g.date, g.locationId)
    if (!check.ok && check.reason === "Food handler card expired" && eligiblePros(data, g, "metro").length) return `/shifts/${g.id}`
  }
  return documents
}

export const compassAgenda = [
  {
    chapter: "rates",
    title: "Onboarding",
    detail: "Venue requirements, agency rates and vendor allowances in Chicago.",
    workspaceId: "ws-compass",
    href: () => "/units",
    steps: [
      {
        title: "A new venue for Levy",
        target: '[data-tour="add-unit"]',
        advance: "unit-opened",
      },
      {
        title: "Set up Soldier Field",
        entry: "/units/new",
        target: '[data-tour="unit-form"] input:is([placeholder="Soldier Field"], [placeholder="LEV-4450"], [placeholder="1410 Special Olympics Dr, Chicago, IL"], [placeholder="60605"])',
        advance: { appears: '[data-tour="unit-submit"]:enabled' },
      },
      {
        title: "Food handler eligibility",
        entry: "/units/new",
        target: '[data-tour="unit-requirements"] button:first-child',
        advance: { appears: '[data-tour="unit-requirements"] button:first-child[aria-pressed="true"]' },
      },
      {
        title: "Ready to order",
        entry: "/units/new",
        target: '[data-tour="unit-submit"]',
        advance: "unit-saved",
      },
      {
        title: "Chicago bartender rates",
        entry: "/rates",
        target: '[data-market="chi"] > button[aria-expanded="false"], [data-market="chi"] [data-position="bartender"] > button',
        advance: { appears: '[data-market="chi"] [data-position="bartender"] > button[aria-expanded="true"]' },
      },
      {
        title: "Bill rate, markup and VA",
        entry: "/rates",
        target: '[data-market="chi"] [data-position="bartender"]',
      },
    ],
  },
  {
    chapter: "shifts",
    title: "Shift Creation",
    detail: "A bartender request for West Loop Arena, from the initial order to a change in headcount.",
    workspaceId: "ws-levy",
    href: () => "/",
    steps: [
      {
        title: "Eight bartenders for West Loop Arena",
        prompt: "Create 8 bartender shifts at West Loop Arena tomorrow from 4pm to 11pm",
        target: "#home-composer",
        advance: "draft-ready",
      },
      {
        title: "Review and release",
        target: '[data-tour="agent-create-shift"]',
        advance: "shift-posted",
      },
      {
        title: "Two more bartenders",
        entry: "posted-shift",
        target: '[data-tour="add-workers"]',
        advance: { appears: '[data-tour="headcount-dialog"][data-state="open"]' },
      },
      {
        title: "Estimate for ten bartenders",
        entry: "posted-shift",
        target: '[data-tour="increase-headcount"], [data-tour="save-headcount"]:enabled',
        advance: "headcount-saved",
      },
    ],
  },
  {
    chapter: "timesheets",
    title: "Timesheets",
    detail: "Breaks, overtime and a discrepancy between Harbor’s hours and the venue clock.",
    workspaceId: "ws-levy",
    href: () => "/timesheets",
    steps: [
      {
        title: "Breaks and overtime",
        target: '[data-tour="labor-flags"]',
        advance: "concert-opened",
      },
      {
        title: "Ana Castillo · $3/hr above the card",
        entry: concertTimesheet,
        target: '[data-tour="use-card-rate"]',
        advance: "rate-saved",
      },
      {
        title: "Harbor’s submitted hours",
        entry: concertTimesheet,
        target: '[data-tour="accept-proposal"], [data-tour="reject-proposal"]',
        advance: "hours-approved",
      },
      {
        title: "A record of each decision",
        entry: concertTimesheet,
        target: '[data-tour="timesheet-history"]',
        advance: "sheet-closed",
      },
    ],
  },
  {
    chapter: "extras",
    title: "Tips and Expenses",
    detail: "Crew parking and individual tips on the Northside Ballpark timesheets.",
    workspaceId: "ws-levy",
    href: crewTimesheets,
    steps: [
      {
        title: "Parking for the crew",
        target: '[aria-label="Select all on this page"], [data-tour="bulk-expense"]',
        advance: { appears: '[data-tour="bulk-expense-dialog"][data-state="open"]' },
      },
      {
        title: "$25 per worker",
        target: '[data-tour="bulk-expense-amount"], [data-tour="bulk-expense-save"]:enabled',
        advance: "expense-saved",
      },
      {
        title: "Individual tips",
        target: '[data-tour="tip-input"]',
        advance: "tip-saved",
      },
      {
        title: "Batch approval",
        target: '[data-tour="approve-clean"]',
        advance: "batch-approved",
      },
    ],
  },
  {
    chapter: "workers",
    title: "Compliance",
    detail: "Worker eligibility, certificate renewals and I-9 verification.",
    workspaceId: "ws-metro",
    href: complianceHref,
    steps: [
      {
        title: "Check who can work",
        target: '[data-tour="assign"], [data-tour="assign-row"][data-worker="Keisha Washington"]:disabled',
        advance: { appears: '[data-tour="assign-dialog"][data-state="open"]' },
      },
      {
        title: "Eligible workers",
        target: '[data-tour="assign-row"][data-ready]:not(:disabled), [data-tour="assign-submit"]:enabled',
        advance: "worker-assigned",
      },
      {
        title: "An expired food handler card",
        entry: profile("Keisha Washington"),
        target: '[data-requirement="foodHandler"]',
        advance: "food-handler",
      },
      {
        title: "I-9 verification",
        entry: profile("Brandon Sanchez"),
        target: '[data-tour="doc-action"][data-doc-id="i9"]',
        advance: "attested",
      },
      {
        title: "Verification history",
        entry: profile("Brandon Sanchez"),
        target: '[data-requirement="i9"] [data-tour="verification-record"]',
        advance: "profile-closed",
      },
    ],
  },
  {
    chapter: "reporting",
    title: "Reporting",
    detail: "Iris Predicts, agency spend and a weekly invoice broken down by department.",
    workspaceId: "ws-compass",
    href: () => "/",
    steps: [
      {
        title: "Iris Predicts",
        target: '[data-tour="predictions"], [data-tour="agent-today"]',
      },
      {
        title: "Last week’s agency spend",
        prompt: "What did we spend by agency last week?",
        target: "#home-composer",
        advance: "report-ready",
      },
      {
        title: "Agency breakdown",
        target: '[data-tour="agent-link"][href^="/reports/spend"]',
        advance: "report-opened",
      },
      {
        title: "Spend and above-card charges",
        entry: "spend-report",
        target: '[data-tour="report-trend"]',
      },
      {
        title: "Weekly invoice breakdown",
        entry: "weekly-invoice",
        target: '[data-tour="group-detail"] table, [data-tour="weekly-invoices"]',
      },
    ],
  },
] as const

export type RehearsalGoal = Extract<(typeof compassAgenda)[number]["steps"][number], { advance: unknown }>["advance"]
