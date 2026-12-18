import assert from "node:assert/strict"
import { test } from "node:test"

import { planHoursApproval } from "@/lib/agent-hours"
import { parseReportRequest, reportReply } from "@/lib/agent-report"
import { parseAgentShift } from "@/lib/agent-shift"
import { certificateFile, showSampleRenewal } from "@/lib/certificate"
import { compassAgenda, visibleRateCards } from "@/lib/compass-agenda"
import { canWork } from "@/lib/compliance"
import { addDaysISO, instantAt, paidHours, todayISO } from "@/lib/dates"
import { compassDemo } from "@/lib/demo-mode"
import { runCommand } from "@/lib/domain/commands"
import { eligiblePros, notifiedSuppliers } from "@/lib/domain/core"
import { laborFlags } from "@/lib/labor"
import { approvalChecks, rateCardOf, scopeOf } from "@/lib/metrics"
import { predictionsFor } from "@/lib/predict"
import { departmentsFor, location, position, rolesFor, syncDirectory, teamFor, workspace } from "@/lib/reference"
import { reportPages, runReport } from "@/lib/reports"
import { generateDemoData } from "@/lib/seed"
import { primaryProposal, timesheetAmount, tippable } from "@/lib/timesheets"
import { readDocument } from "@/lib/verification"
import { navFor } from "@/components/shell/nav-config"
import { CHAPTER_ORDER, CHAPTERS, SCRIPT, STEPS, canContinueRehearsal, rehearsalCertificate, rehearsalText, watchRehearsalStep, type TourContext } from "@/components/tour/script"
import { hasDatabase } from "@/server/db"

const as = (id: string) => ({ ws: workspace(id), now: new Date().toISOString() })

test("the local rehearsal uses memory, keeps extras with the buyer and returns to Compass for reporting", () => {
  assert.ok(compassDemo, "Run with NEXT_PUBLIC_COMPASS_DEMO=1")
  assert.equal(hasDatabase(), false)
  assert.deepEqual(generateDemoData().sourcing, [])
  assert.deepEqual(compassAgenda.map((part) => [part.title, part.workspaceId]), [
    ["Onboarding", "ws-compass"],
    ["Shift Creation", "ws-levy"],
    ["Timesheets", "ws-levy"],
    ["Tips and Expenses", "ws-levy"],
    ["Compliance", "ws-metro"],
    ["Reporting", "ws-compass"],
  ])
  const corporate = workspace("ws-compass")
  assert.equal(corporate.user.firstName, "Laura")
  assert.equal(teamFor(corporate).find((member) => member.role === "Program admin")?.name, corporate.user.name)
  for (const part of compassAgenda) {
    const nav = navFor(workspace(part.workspaceId))
    assert.ok(nav.some((item) => item.href === "/rates"))
    assert.ok(!nav.some((item) => item.href.startsWith("/procurement")))
  }
})

test("the agenda uses title-only cues without click instructions, with rate review before the hours decision", () => {
  assert.deepEqual(CHAPTER_ORDER.map((id) => CHAPTERS[id].label), compassAgenda.map((part) => part.title))
  assert.deepEqual(SCRIPT.filter((item) => item.kind === "chapter").map((part) => part.wsId), compassAgenda.map((part) => part.workspaceId))
  assert.equal(STEPS.length, 28)
  const review = SCRIPT.findIndex((item) => item.id === "rates-5")
  assert.ok(review > 0)
  assert.equal(SCRIPT[review + 1].id, "chapter-shifts")
  const rates = compassAgenda[0].steps.filter((step) => "entry" in step && step.entry === "/rates")
  assert.equal(rates.length, 2)
  assert.match(rates[1].target, /data-market="chi".*data-position="bartender"/)
  assert.match(rates[1].title, /VA/)
  assert.doesNotMatch(JSON.stringify(compassAgenda[0]), /West Loop|loc-wla|rate.changes?|trace a change/i)
  for (const step of STEPS) {
    assert.ok(step.title && !step.action && !step.body)
    assert.doesNotMatch(step.label, /click|tour|attest|accrual|issuer|sample/i)
    assert.ok(!step.skip && !step.fill && !step.onDone && !step.done && !step.needs && !step.clicks)
  }
  const targets = compassAgenda[2].steps.map((step) => step.target)
  const rate = targets.indexOf('[data-tour="use-card-rate"]')
  assert.ok(rate >= 0 && rate < targets.findIndex((t) => t.includes("accept-proposal") && t.includes("reject-proposal")))
  assert.equal(cue("timesheets-2").label, "Harbor’s submitted hours")
})

const cue = (id: string) => STEPS.find((s) => s.id === id)!

function visit(id: string, data: TourContext["data"], overrides: Partial<TourContext> = {}): TourContext {
  const step = cue(id)
  const ctx: TourContext = {
    data, wsId: step.wsId, thread: [], path: "/", params: new URLSearchParams(), enteredAt: "",
    base: { ...data.counters, at: "" }, ...overrides,
  }
  const [path, query] = step.href(ctx).split("?")
  return { ...ctx, path, params: new URLSearchParams(query) }
}

function destination(id: string, data: TourContext["data"], overrides: Partial<TourContext> = {}) {
  return cue(id).href(visit(id, data, overrides))
}

function watch(id: string, data: TourContext["data"], overrides: Partial<TourContext> = {}) {
  const start = visit(id, data, overrides)
  const matches = watchRehearsalStep(cue(id), start)!
  return (update: Partial<TourContext>, acted = true) => matches({ ...start, ...update }, acted)
}

test("presenter text stays scoped to the selected example, screen and workspace", () => {
  const data = generateDemoData()
  const text = (id: string, path: string, wsId: string) => {
    const step = STEPS.find((s) => s.id === id)!
    return rehearsalText(step, { data, path, wsId, thread: [], params: new URLSearchParams(), enteredAt: "", base: { ...data.counters, at: "" } })
  }
  for (const id of ["rates-1", "rates-2", "rates-3"]) {
    const fields = text(id, "/units/new", "ws-compass")
    assert.deepEqual(fields.map(([, value]) => value), ["Soldier Field", "LEV-4450", "1410 Special Olympics Dr, Chicago, IL", "60605"])
  }
  assert.deepEqual(text("rates-2", "/units", "ws-compass"), [])
  assert.deepEqual(text("rates-2", "/units/new", "ws-levy"), [])
  assert.deepEqual(text("shifts-0", "/", "ws-levy"), [["#home-composer", compassAgenda[1].steps[0].prompt]])
  assert.deepEqual(text("shifts-0", "/", "ws-compass"), [])
  assert.deepEqual(text("shifts-1", "/", "ws-levy"), [])
  assert.deepEqual(text("timesheets-1", "/timesheets", "ws-levy"), [])
  assert.deepEqual(text("reporting-1", "/", "ws-compass"), [["#home-composer", "What did we spend by agency last week?"]])
  assert.deepEqual(text("reporting-1", "/", "ws-levy"), [])
  assert.deepEqual(text("extras-2", "/timesheets", "ws-levy"), [])
  assert.deepEqual(rehearsalText(cue("extras-1"), visit("extras-1", data)), [['[data-tour="bulk-expense-amount"]', "25"]])
  assert.deepEqual(rehearsalText(cue("extras-2"), visit("extras-2", data)), [['[data-tour="tip-input"]', "40"]])
})

test("only Keisha’s card can start the sample; closing before verification cannot skip it and repeat visits replay it", () => {
  const data = generateDemoData()
  const step = cue("workers-2")
  const ctx = visit(step.id, data)
  const sample = rehearsalCertificate(step, ctx)
  assert.ok(sample && !sample.replay)
  const pro = data.pros.find((p) => p.id === sample.proId)
  assert.ok(pro)
  assert.equal(`${pro.firstName} ${pro.lastName}`, "Keisha Washington")
  assert.equal(step.placement, "left")
  assert.equal(compassAgenda[4].steps[2].target, '[data-requirement="foodHandler"]')
  assert.equal(rehearsalCertificate(step, visit("workers-3", data)), undefined)
  assert.equal(rehearsalCertificate(cue("workers-3"), ctx), undefined)
  assert.equal(rehearsalCertificate(step, { ...ctx, wsId: "ws-compass" }), undefined)
  assert.equal(rehearsalCertificate(step, { ...ctx, params: new URLSearchParams() }), undefined)
  const file = certificateFile(pro, "foodHandler", todayISO())
  const saved = runCommand("verifyRequirement", data, as("ws-metro"), {
    proId: pro.id, requirement: "foodHandler", ...readDocument("foodHandler", pro.id, todayISO()), file: file.name, attested: true,
  })
  const renewed = saved.data.pros.find((p) => p.id === pro.id)!.compliance
  assert.equal(renewed.foodHandler?.verification?.result, "verified")
  assert.equal(renewed.foodHandler?.verification?.file, file.name)
  assert.deepEqual(renewed.i9, pro.compliance.i9)
  assert.deepEqual(rehearsalCertificate(step, { ...ctx, data: saved.data }), { ...sample, replay: true })
  const progress = watch(step.id, data)
  assert.equal(progress({ params: new URLSearchParams("filter=not_compliant") }, false), false)
  assert.equal(progress({ data: saved.data }), false)
  assert.equal(progress({ data: saved.data, params: new URLSearchParams("filter=not_compliant") }), true)
})

test("even an instant save waits for upload, reading and verification", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const shown: string[] = []
  const result = showSampleRenewal(new AbortController().signal, (phase) => shown.push(phase), async () => {
    shown.push("saved")
    return { result: "verified" }
  })
  assert.deepEqual(shown, ["uploading"])
  for (const [duration, next] of [[1000, "reading"], [1500, "verifying"], [1700, "saved"]] as const) {
    t.mock.timers.tick(duration - 1)
    await Promise.resolve()
    assert.notEqual(shown.at(-1), next)
    t.mock.timers.tick(1)
    await Promise.resolve()
    assert.equal(shown.at(-1), next)
  }
  assert.deepEqual(await result, { result: "verified" })
})

test("leaving a sample partway through cancels its pending verification", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  const controller = new AbortController()
  const result = showSampleRenewal(controller.signal, () => {}, async () => assert.fail("Should not save after leaving"))
  t.mock.timers.tick(1000)
  await Promise.resolve()
  controller.abort()
  t.mock.timers.tick(1500)
  assert.equal(await result, undefined)
})

test("page changes follow the agenda without opening a seeded or stale order", () => {
  const data = generateDemoData()
  const routes = (chapter: string) => STEPS.filter((step) => step.chapter === chapter).map((step) => destination(step.id, data))
  assert.deepEqual(routes("rates"), ["/units", "/units/new", "/units/new", "/units/new", "/rates", "/rates"])
  assert.deepEqual(routes("shifts"), ["/", "/", "/", "/"])
  assert.equal(destination("timesheets-0", data), "/timesheets")
  assert.deepEqual(routes("reporting").slice(0, -1), ["/", "/", "/", "/reports/spend"])
  assert.equal(destination("timesheets-1", { ...data, timesheets: [] }), "/timesheets")
  assert.equal(destination("workers-2", { ...data, pros: [] }), "/professionals?filter=not_compliant")
})

test("only newly completed controls advance; a previous visit, other page or talking point stays put", () => {
  const data = generateDemoData()
  for (const step of STEPS) {
    const start = visit(step.id, data)
    if (!step.goal) {
      assert.equal(watchRehearsalStep(step, start), undefined)
    } else if (typeof step.goal === "object") {
      let visible = true
      const matches = watchRehearsalStep(step, start, () => visible)!
      assert.equal(matches(start, false), false, step.id)
      visible = false
      assert.equal(matches(start, false), false)
      visible = true
      assert.equal(matches({ ...start, path: "/elsewhere" }, false), false)
      assert.equal(matches(start, false), true)
      assert.equal(matches(start, false), false)
    }
  }
  assert.equal(watch("rates-0", data)({ path: "/units/new" }, false), true)
  assert.equal(watch("rates-0", data)({ path: "/agencies/new" }, false), false)
})

test("new locations show only their approved, priced roles; an agency sees only its own rates", () => {
  const data = generateDemoData()
  const result = runCommand("onboardUnit", data, as("ws-compass"), {
    buyerId: "levy-chi", name: "Soldier Field", kind: "Stadium", costCenter: "LEV-4450", zip: "60605",
    address: "1410 Special Olympics Dr, Chicago, IL", requires: ["foodHandler"],
    departments: departmentsFor("Stadium", "LEV-4450"), positionIds: rolesFor("Stadium"),
  })
  const added = watch("rates-3", data)
  const redirect = { path: "/units", params: new URLSearchParams({ unit: result.result }) }
  assert.equal(added(redirect), false)
  assert.equal(added({ data: result.data }), false)
  assert.equal(added({ ...redirect, data: result.data }), true)
  syncDirectory(result.data.directory)
  try {
    const site = location(result.result)
    assert.deepEqual(site.requires, ["foodHandler"])
    const cards = visibleRateCards(result.data, workspace("ws-compass"), site)
    assert.ok(cards.length)
    assert.ok(cards.every((c) => site.positionIds?.includes(c.positionId) && result.data.approvals[site.buyerId].includes(c.supplierId) && c.cityId === site.cityId))
    const mine = visibleRateCards(result.data, workspace("ws-metro"))
    assert.ok(mine.length && mine.every((c) => c.supplierId === "metro"))
  } finally {
    syncDirectory()
  }
})

for (const day of ["2026-12-16", "2026-12-18", "2026-12-19"]) {
  test(`manual request, timesheet review and agency compliance on ${day}`, (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: instantAt(day, "14:00").getTime() })
    assert.equal(todayISO(), day)
    const data = generateDemoData()
    const buyer = as("ws-levy")
    const { draft } = parseAgentShift(compassAgenda[1].steps[0].prompt, "levy-chi")
    assert.ok(draft)
    assert.equal(draft.date, addDaysISO(day, 1))
    assert.equal(paidHours(draft.start, draft.end, draft.breakMins), 6.5)
    const loc = location(draft.locationId)
    const pos = position(draft.positionId)
    const cards = visibleRateCards(data, workspace("ws-compass"), loc).filter((c) => c.positionId === pos.id)
    assert.deepEqual(cards, notifiedSuppliers(data, loc.buyerId, loc.cityId, pos.id).map(({ card }) => card))
    assert.deepEqual(cards.map((c) => c.supplierId), ["crewline", "instawork", "harbor"])
    const input = { ...draft, dates: [draft.date], instructions: pos.duties, attire: pos.attire, tips: true }
    const draftThread: TourContext["thread"] = [{ id: 1, from: "agent", text: "Review", actions: [{ kind: "create-shift", input, key: "request", label: "Create and send" }] }]
    assert.equal(watch("shifts-0", data)({ thread: draftThread }, false), true)
    assert.equal(watch("shifts-0", data, { thread: draftThread })({}, false), false)
    const booking = runCommand("createShifts", data, buyer, input)
    const posted = booking.data.groups.find((g) => g.id === booking.result[0])
    assert.equal(posted?.departmentId, "bars")
    assert.equal(posted.slots.length, 8)
    assert.equal(posted.billRate, cards[0].billRate)
    const href = `/shifts/${posted.id}`
    const thread: TourContext["thread"] = [{ id: 2, from: "agent", text: "Posted", actions: [{ kind: "link", label: "View created shift", href }] }]
    const base = { ...data.counters, at: buyer.now }
    const release = watch("shifts-1", data, { thread: draftThread })
    assert.equal(release({ data: booking.data }), false)
    assert.equal(release({ data: booking.data, thread }), true)
    assert.equal(destination("shifts-2", booking.data, { base, thread }), href)
    assert.equal(destination("shifts-3", booking.data, { base, thread }), href)
    assert.equal(destination("shifts-3", booking.data, { thread }), "/")
    assert.equal(destination("shifts-3", booking.data, { base, thread, wsId: "ws-metro" }), "/")
    assert.equal(destination("shifts-3", data, { base, thread }), "/")
    const save = watch("shifts-3", booking.data, { base, thread })
    assert.equal(save({}), false)
    const extra = runCommand("setHeadcount", booking.data, buyer, { groupId: posted.id, headcount: 10 })
    assert.equal(save({ data: extra.data }), true)

    const plan = planHoursApproval(booking.data, "levy-chi", {})
    const sheet = plan.flagged.find(({ t }) => t.locationId === loc.id && t.hours === 9.5 && t.supplierId === "harbor")?.t
    assert.ok(sheet)
    assert.equal(destination("timesheets-1", booking.data), `/timesheets?ts=${sheet.id}`)
    assert.equal(destination("timesheets-2", booking.data), `/timesheets?ts=${sheet.id}`)
    assert.equal(watch("timesheets-0", booking.data)({ params: new URLSearchParams({ ts: sheet.id }) }, false), true)
    assert.equal(data.pros.find((p) => p.id === sheet.proId)?.firstName, "Ana")
    const rate = rateCardOf(data, sheet.supplierId, sheet.locationId, sheet.positionId)!.billRate
    assert.equal(sheet.billRate, rate + 3)
    assert.equal(primaryProposal(approvalChecks(data, sheet)), undefined)
    const rateOnly = plan.flagged.find((row) => row.check.id === "above_card" && !row.others.length)
    assert.ok(rateOnly && plan.clean.length)
    const batch = runCommand("approveTimesheets", booking.data, buyer, { ids: [sheet.id, rateOnly.t.id, plan.clean[0].id] })
    assert.equal(batch.result.approved, 1)
    assert.equal(batch.result.flagged, 2)
    assert.throws(() => runCommand("correctTimesheet", batch.data, buyer, { id: sheet.id, clockIn: "16:00", clockOut: "00:30", breakMins: 30, reason: "Matched to the clock" }), /above-card/)
    assert.throws(() => runCommand("setTimesheetRate", batch.data, buyer, { id: sheet.id, billRate: rate - 1 }), /current rate card/)
    const rated = runCommand("setTimesheetRate", batch.data, buyer, { id: sheet.id, billRate: rate })
    const changed = rated.data.timesheets.find((row) => row.id === sheet.id)!
    assert.equal(changed.status, "pending_approval")
    assert.equal(watch("timesheets-1", booking.data)({ data: batch.data }), false)
    assert.equal(watch("timesheets-1", batch.data)({ data: rated.data }), true)
    assert.equal(destination("timesheets-2", rated.data), `/timesheets?ts=${sheet.id}`)
    const fix = primaryProposal(approvalChecks(rated.data, changed))
    assert.ok(fix?.clockIn && fix.clockOut)
    assert.equal(fix.hours, 8)
    const decision = cue("timesheets-2")
    assert.equal(canContinueRehearsal(decision, visit(decision.id, rated.data)), false)
    const accepted = runCommand("approveTimesheets", rated.data, buyer, { ids: [sheet.id], reason: "Accepted Harbor’s submitted hours" })
    assert.equal(accepted.data.timesheets.find((t) => t.id === sheet.id)?.hours, 9.5)
    assert.equal(watch(decision.id, rated.data)({ data: accepted.data }), true)
    assert.equal(canContinueRehearsal(decision, visit(decision.id, accepted.data)), true)
    assert.equal(destination("timesheets-3", accepted.data), `/timesheets?filter=done&ts=${sheet.id}`)
    const corrected = runCommand("correctTimesheet", rated.data, buyer, { id: sheet.id, clockIn: fix.clockIn, clockOut: fix.clockOut, breakMins: fix.breakMins, reason: fix.reason })
    const final = corrected.data.timesheets.find((row) => row.id === sheet.id)!
    assert.deepEqual(final.history.slice(sheet.history.length, sheet.history.length + 3).map((h) => h.action), ["rated", "corrected", "approved"])
    assert.equal(final.hours, 8)
    assert.equal(watch("timesheets-2", rated.data)({ data: corrected.data, params: new URLSearchParams() }), true)
    assert.equal(destination("timesheets-3", corrected.data), `/timesheets?filter=done&ts=${sheet.id}`)
    assert.equal(watch("timesheets-3", corrected.data)({ params: new URLSearchParams("filter=done") }, false), true)
    assert.deepEqual(corrected.data.rateCards, data.rateCards)
    assert.deepEqual(new Set(laborFlags(data, "levy-chi", day).map((f) => f.kind)), new Set(["break", "overtime"]))

    const agency = as("ws-metro")
    const link = compassAgenda[4].href(corrected.data)
    const shift = corrected.data.groups.find((g) => `/shifts/${g.id}` === link)
    assert.ok(shift)
    const worker = data.pros.find((p) => p.firstName === "Keisha" && p.lastName === "Washington" && p.supplierId === "metro")!
    assert.equal(destination("workers-0", corrected.data), link)
    assert.equal(destination("workers-1", corrected.data), link)
    assert.equal(destination("workers-2", corrected.data), `/professionals?filter=not_compliant&pro=${worker.id}`)
    assert.equal(canWork(worker, shift.positionId, shift.date, shift.locationId).reason, "Food handler card expired")
    const assign = watch("workers-1", corrected.data)
    const blocked = runCommand("assignPros", corrected.data, agency, { groupId: shift.id, proIds: [worker.id] })
    assert.equal(blocked.result, 0)
    assert.equal(assign({ data: blocked.data }), false)
    const ready = eligiblePros(corrected.data, shift, "metro")[0]
    const assigned = runCommand("assignPros", corrected.data, agency, { groupId: shift.id, proIds: [ready.id] })
    assert.equal(assigned.result, 1)
    assert.equal(assign({ data: assigned.data }), true)
    const pro = data.pros.find((p) => p.supplierId === "metro" && p.firstName === "Brandon" && p.lastName === "Sanchez")!
    assert.equal(destination("workers-3", corrected.data), `/professionals?filter=not_compliant&pro=${pro.id}`)
    const attested = runCommand("verifyRequirement", corrected.data, agency, { proId: pro.id, requirement: "i9", ...readDocument("i9", pro.id, day), attested: true })
    const proof = attested.data.pros.find((p) => p.id === pro.id)?.compliance.i9?.verification
    assert.equal(proof?.attestedBy, agency.ws.user.name)
    assert.equal(proof.at, agency.now)
    const attest = watch("workers-3", corrected.data)
    assert.equal(attest({}), false)
    assert.equal(attest({ data: assigned.data }), false)
    assert.equal(attest({ data: attested.data }, false), false)
    assert.equal(attest({ data: attested.data, wsId: "ws-compass" }), false)
    assert.equal(attest({ data: attested.data, params: new URLSearchParams({ pro: worker.id }) }), false)
    assert.equal(attest({ data: attested.data }), true)
    assert.equal(watch("workers-3", attested.data)({ data: { ...attested.data } }), false)
    const record = watch("workers-4", attested.data)
    assert.equal(record({}, false), false)
    assert.equal(record({ params: new URLSearchParams("filter=not_compliant") }, false), true)
    assert.equal(destination("workers-4", attested.data), `/professionals?filter=not_compliant&pro=${pro.id}`)
    assert.equal(compassAgenda[4].href({ ...data, groups: [] }), "/professionals?filter=not_compliant")
  })
}

for (const day of ["2026-12-16", "2026-12-19"]) {
  test(`the same crew gets parking and a tip before approval on ${day}`, (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: instantAt(day, "14:00").getTime() })
    const data = generateDemoData()
    const buyer = as("ws-levy")
    const id = visit("extras-0", data).params.get("shift")
    const crew = data.timesheets.filter((t) => t.groupId === id)
    assert.equal(crew.length, 4)
    assert.ok(crew.every((t) => t.status === "pending_approval" && tippable(data, t) && !approvalChecks(data, t).length))
    const ids = crew.map((t) => t.id)
    const parking = runCommand("addExpenses", data, buyer, { timesheetIds: ids, kind: "parking", amount: 25 })
    assert.equal(parking.result, crew.length)
    assert.equal(watch("extras-1", data)({ data: parking.data }), true)
    assert.equal(watch("extras-2", data)({ data: parking.data }), false)
    assert.equal(destination("extras-2", parking.data), `/timesheets?shift=${id}`)
    const tip = runCommand("setTips", parking.data, buyer, { entries: [{ timesheetId: ids[0], tips: 40 }] })
    assert.equal(watch("extras-2", parking.data)({ data: tip.data }), true)
    assert.equal(destination("extras-3", tip.data), `/timesheets?shift=${id}`)
    const updated = tip.data.timesheets.find((t) => t.id === ids[0])!
    assert.equal(timesheetAmount(updated), timesheetAmount(crew[0]) + 65)
    const approved = runCommand("approveTimesheets", tip.data, buyer, { ids })
    assert.equal(approved.result.approved, crew.length)
    assert.equal(watch("extras-3", tip.data)({ data: approved.data }), true)
  })
}

test("one corporate invoice talking point opens a weekly breakdown with department charges", () => {
  const data = generateDemoData()
  const invoices = STEPS.filter((step) => destination(step.id, data).startsWith("/invoices"))
  assert.equal(invoices.length, 1)
  const [step] = invoices
  assert.equal(step, STEPS.at(-1))
  assert.equal(step.wsId, "ws-compass")
  assert.equal(step.goal, undefined)
  const group = data.invoiceGroups.find((g) => `/invoices/groups/${g.id}` === destination(step.id, data))
  assert.ok(group?.week)
  assert.ok(data.invoices.some((i) => group.invoiceIds.includes(i.id) && i.lines.some((l) => l.locationId === "loc-wla" && l.positionId === "bartender")))
  assert.equal(destination(step.id, { ...data, invoiceGroups: [] }), "/invoices")
})

test("reporting keeps above-card spend in last week’s report, then goes straight to the invoice", () => {
  const data = generateDemoData()
  const ws = workspace("ws-compass")
  assert.ok(predictionsFor(data, ws).length)
  assert.equal(cue("reporting-0").label, "Iris Predicts")
  const spec = parseReportRequest(compassAgenda[5].steps[1].prompt, ws)!
  const reply = reportReply(data, spec, ws)
  const thread: TourContext["thread"] = [{ id: 3, from: "agent", ...reply }]
  assert.ok(reply.report?.rows.length)
  assert.equal(watch("reporting-1", data)({ thread }, false), true)
  assert.equal(watch("reporting-1", data, { thread })({ thread }, false), false)
  const open = watch("reporting-2", data, { thread })
  assert.equal(open({ path: "/reports/spend" }, false), false)
  assert.equal(open(visit("reporting-3", data, { thread }), false), true)
  assert.equal(destination("reporting-3", data, { thread }), reply.actions[0].href)
  assert.match(destination("reporting-4", data, { thread }), /^\/invoices\/groups\//)
  const spend = reportPages("compass").find((page) => page.id === "spend")!
  const harbor = runReport(data, { ...spend.table, period: spec.period, from: spec.from, to: spec.to }, scopeOf(ws)).groups.find((g) => g.key === "harbor")
  assert.ok((harbor?.values.overCard ?? 0) > 0)
})
