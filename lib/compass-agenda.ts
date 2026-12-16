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
    detail: "Set up a Levy venue, then show Foodbuy how to compare contracted rates and trace a change.",
    workspaceId: "ws-compass",
    href: () => "/units",
    steps: [
      {
        title: "A new venue for Levy",
        instructions: "Compass sets the cost centers, roles and requirements for each venue.",
        action: "Click Add a unit",
        target: '[data-tour="add-unit"]',
        advance: "unit-opened",
      },
      {
        title: "Set up Soldier Field",
        entry: "/units/new",
        instructions: "Levy · Chicago, Stadium. Use LEV-4450 and 1410 Special Olympics Dr, Chicago, IL 60605.",
        action: "Enter the venue details",
        target: '[data-tour="unit-form"] input:is([placeholder="Soldier Field"], [placeholder="LEV-4450"], [placeholder="1410 Special Olympics Dr, Chicago, IL"], [placeholder="60605"])',
        advance: { appears: '[data-tour="unit-submit"]:enabled' },
      },
      {
        title: "One requirement per role",
        entry: "/units/new",
        instructions: "Watch the eligible worker count change as the rule takes effect across roles.",
        action: "Select Food handler card",
        target: '[data-tour="unit-requirements"] button:first-child',
        advance: { appears: '[data-tour="unit-requirements"] button:first-child[aria-pressed="true"]' },
      },
      {
        title: "Ready to order",
        entry: "/units/new",
        instructions: "Check the departmental cost centers before saving Soldier Field under Levy · Chicago.",
        action: "Click Add unit",
        target: '[data-tour="unit-submit"]',
        advance: "unit-saved",
      },
      {
        title: "What does a bartender cost?",
        entry: "/rates",
        instructions: "Foodbuy can compare worker pay, agency markup and the bill rate in one place.",
        action: "Expand Chicago, IL, then Bartender",
        target: '[data-market="chi"] > button[aria-expanded="false"], [data-market="chi"] [data-position="bartender"] > button',
        advance: { appears: '[data-market="chi"] [data-position="bartender"] > button[aria-expanded="true"]' },
      },
      {
        title: "Rates for West Loop Arena",
        entry: "/rates",
        instructions: "Narrow the list to agencies approved for the venue where Jordan will order shifts.",
        action: "Location → West Loop Arena → Bartender",
        target: '[data-tour="live-rates"]:not([data-unit="loc-wla"]) [data-slot="popover-trigger"], [data-unit="loc-wla"] [data-position="bartender"] > button',
        advance: { appears: '[data-unit="loc-wla"] [data-position="bartender"] > button[aria-expanded="true"]' },
      },
      {
        title: "Approved agency rates",
        entry: "/rates",
        instructions: "These are the agencies and bill rates Jordan can use when ordering a bartender at West Loop Arena.",
        action: "Compare the agencies’ pay, markup and bill rate",
        target: '[data-unit="loc-wla"] [data-position="bartender"]',
      },
      {
        title: "Follow a rate change",
        entry: "/rates",
        instructions: "The history shows who changed the rate, when and how it was updated.",
        action: "Compare the previous and current rates",
        target: '[data-tour="rate-changes"]',
      },
    ],
  },
  {
    chapter: "shifts",
    title: "Shift creation",
    detail: "Order eight bartenders, review the estimated cost and adjust the headcount as the event changes.",
    workspaceId: "ws-levy",
    href: () => "/",
    steps: [
      {
        title: "Order in a sentence",
        instructions: "Create 8 bartender shifts at West Loop Arena tomorrow from 4pm to 11pm",
        action: "Type the request and press Enter",
        target: "#home-composer",
        advance: "draft-ready",
      },
      {
        title: "Review and release",
        instructions: "Check eight bartenders at 6.5 paid hours each, charged to Bars. The first agency gets the order; the others get any remaining spots in turn.",
        action: "Click Create and send",
        target: '[data-tour="agent-create-shift"]',
        advance: "shift-posted",
      },
      {
        title: "The event grows",
        entry: "posted-shift",
        instructions: "Check how many spots are filled and which agencies have the order. Now the venue needs two more bartenders.",
        action: "Click Add workers",
        target: '[data-tour="add-workers"]',
        advance: { appears: '[data-tour="headcount-dialog"][data-state="open"]' },
      },
      {
        title: "Two more bartenders",
        entry: "posted-shift",
        instructions: "Bring the headcount to ten and review the new estimate.",
        action: "Click + twice, then Save",
        target: '[data-tour="increase-headcount"], [data-tour="save-headcount"]:enabled',
        advance: "headcount-saved",
      },
    ],
  },
  {
    chapter: "timesheets",
    title: "Timesheets",
    detail: "Stay with Jordan at West Loop Arena. Review last night’s concert, correct a rate and approve the hours that match the clock.",
    workspaceId: "ws-levy",
    href: () => "/timesheets",
    steps: [
      {
        title: "Breaks and overtime",
        instructions: "Look for a missing break and a worker over 40 hours with one agency, including booked shifts.",
        action: "Review the flags above Needs approval",
        target: '[data-tour="labor-flags"]',
        advance: "concert-opened",
      },
      {
        title: "Ana Castillo’s concert shift",
        entry: concertTimesheet,
        instructions: "Harbor billed 9.5 hours against eight on the clock, at $3/hr over the card. Fix the rate on this timesheet first.",
        action: "Compare the hours, then click Use card rate",
        target: '[data-tour="use-card-rate"]',
        advance: "rate-saved",
      },
      {
        title: "Then check the hours",
        entry: concertTimesheet,
        instructions: "The clock shows eight hours. Review the proposed correction and the updated amount.",
        action: "Click Approve at 8.00 hrs",
        target: '[data-tour="accept-proposal"]',
        advance: "hours-approved",
      },
      {
        title: "A record of each decision",
        entry: concertTimesheet,
        instructions: "History shows who changed the rate, corrected the hours and approved the charge.",
        action: "Show History, then close the timesheet",
        target: '[data-tour="timesheet-history"]',
        advance: "sheet-closed",
      },
    ],
  },
  {
    chapter: "extras",
    title: "Tips and expenses",
    detail: "Jordan covers the bar crew’s parking at Northside Ballpark, adds a worker’s tip and approves the clean timesheets.",
    workspaceId: "ws-levy",
    href: crewTimesheets,
    steps: [
      {
        title: "Parking for the crew",
        instructions: "Levy reimburses parking for everyone who worked the night game. Enter the same expense once for the whole crew.",
        action: "Select all rows, then click Add expense",
        target: '[aria-label="Select all on this page"], [data-tour="bulk-expense"]',
        advance: { appears: '[data-tour="bulk-expense-dialog"][data-state="open"]' },
      },
      {
        title: "Add the parking expense",
        instructions: "Leave Parking selected. Each worker gets $25, billed at cost with their hours.",
        action: "Enter 25 and click Add $25.00 to each",
        target: '[data-tour="bulk-expense-amount"], [data-tour="bulk-expense-save"]:enabled',
        advance: "expense-saved",
      },
      {
        title: "Add a worker’s tip",
        instructions: "Tips go directly to workers without markup. Enter an individual amount here, or ask Iris to split a pool by hours.",
        action: "Enter 40 in a Tips cell and press Enter",
        target: '[data-tour="tip-input"]',
        advance: "tip-saved",
      },
      {
        title: "Approve the clean batch",
        instructions: "Check the updated amount with tips and parking. Jordan can approve the matches together. Exceptions stay in the queue.",
        action: "Click Approve clean timesheets",
        target: '[data-tour="approve-clean"]',
        advance: "batch-approved",
      },
    ],
  },
  {
    chapter: "workers",
    title: "Compliance",
    detail: "Switch to Metro for a separate open shift. Show HR what blocks an assignment and what evidence the agency records.",
    workspaceId: "ws-metro",
    href: complianceHref,
    steps: [
      {
        title: "Check who can work",
        instructions: "Metro can see which workers qualify before committing anyone to the shift.",
        action: "Click Assign workers",
        target: '[data-tour="assign"], [data-tour="assign-row"][data-worker="Keisha Washington"]:disabled',
        advance: { appears: '[data-tour="assign-dialog"][data-state="open"]' },
      },
      {
        title: "Fill an open spot",
        instructions: "Compare a Ready worker with Keisha Washington. Her expired food handler card blocks assignment.",
        action: "Select a Ready worker, then Assign 1 Worker",
        target: '[data-tour="assign-row"][data-ready]:not(:disabled), [data-tour="assign-submit"]:enabled',
        advance: "worker-assigned",
      },
      {
        title: "An expired food handler card",
        entry: profile("Keisha Washington"),
        instructions: "Keisha’s expired card blocked the assignment. Iris reads the replacement and checks the certificate number with the issuer.",
        action: "Show the expiry date and upload the new card",
        target: '[data-requirement="foodHandler"]',
        advance: "food-handler",
      },
      {
        title: "Agency attestation",
        entry: profile("Brandon Sanchez"),
        instructions: "Brandon Sanchez’s employer has completed verification in this example. Metro records that attestation here.",
        action: "Click Attest beside Work authorization (I-9)",
        target: '[data-tour="doc-action"][data-doc-id="i9"]',
        advance: "attested",
      },
      {
        title: "Who attested, and when",
        entry: profile("Brandon Sanchez"),
        instructions: "Compass can see who at Metro attested and when. The agency remains responsible for the underlying check.",
        action: "Show the timestamp, then close the record",
        target: '[data-requirement="i9"] [data-tour="verification-record"]',
        advance: "profile-closed",
      },
    ],
  },
  {
    chapter: "reporting",
    title: "Reporting and Iris Predicts",
    detail: "Back with Priya at Compass, spot a risk on the dashboard and follow a question about spend into the agency report.",
    workspaceId: "ws-compass",
    href: () => "/",
    steps: [
      {
        title: "Iris Predicts",
        instructions: "Priya can spot venues spending more than usual and upcoming shifts at risk of starting short.",
        action: "Point out the signals and how Iris explains them",
        target: '[data-tour="predictions"], [data-tour="agent-today"]',
      },
      {
        title: "Ask about agency spend",
        instructions: "What did we spend by agency last week?",
        action: "Send the question to Iris",
        target: "#home-composer",
        advance: "report-ready",
      },
      {
        title: "Open the report",
        instructions: "Compare the total with the previous week and see which agencies account for the largest share.",
        action: "Click Open the report",
        target: '[data-tour="agent-link"][href^="/reports/spend"]',
        advance: "report-opened",
      },
      {
        title: "Spend by agency",
        entry: "spend-report",
        instructions: "The same dates carry over. Compare spend, hours and cost per hour across agencies. The table is available as a CSV.",
        action: "Compare the agency rows",
        target: '[data-tour="report-table"]',
      },
      {
        title: "Above the rate card",
        entry: "/reports/spend",
        instructions: "Widen the view to 90 days. Non-compliant spend isolates the extra dollars billed above contracted rates.",
        action: "Point out Harbor’s above-card spend",
        target: '[data-tour="over-card"]',
      },
    ],
  },
] as const

export type RehearsalGoal = Extract<(typeof compassAgenda)[number]["steps"][number], { advance: unknown }>["advance"]
