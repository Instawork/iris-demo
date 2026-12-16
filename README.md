# Iris

Iris is a staffing VMS for the Compass program. Compass, location buyers and staffing agencies work in the same six-page workspace with persona-specific data and actions:

- Dashboard
- Shifts
- Supplier Rates
- Professionals
- Invoices
- Uploads

It covers the workflow from agency onboarding and rate uploads through shift fulfillment, hours approval, generated invoices and anomaly review.

## How it works

- **One shared state per demo tenant.** The server owns the data. Each tenant is one document in Postgres, written on every change, with an append-only event log (`iris_events`) recording who did what.
- **Every write is a server command.** The browser sends named commands to `/api/commands`. The server checks that the signed-in workspace may do it (only an agency can staff its shifts, only the buyer approves its hours), applies it, saves it, then streams the change to every signed-in device over `/api/events`.
- **Real people, separate devices.** Each device signs in as a persona at `/sign-in`, so a buyer on a laptop, an agency on a tablet and Compass on a phone all see each other's actions live.
- **A scheduler releases shifts.** Shifts go to agencies in the buyer's order, a tier every few hours, on the server's clock. Agencies nobody is signed in as are staffed by the server so the demo never stalls; an agency someone is playing is left to that person.

Domain rules live in `lib/domain/` and run on the server. `lib/store.ts` is the browser's live copy of the server data.

## Run locally

Requires Node 20.9 or newer and Postgres.

```bash
cp .env.example .env.local   # point DATABASE_URL at a local database
npm ci
npm run dev
```

Open <http://localhost:4848> and choose a persona. Set `PORT` to use another port. Without `DATABASE_URL`, state lives in server memory until the server restarts.

To act as two people at once, use two browsers (or a private window): each keeps its own session.

### Compass rehearsal

Run `npm run demo:compass` and open <http://127.0.0.1:4850>. This opt-in mode binds to loopback, uses a separate in-memory tenant even if `.env.local` defines `DATABASE_URL`, and leaves the regular demo available via `npm run dev`. Use `IRIS_DEMO_PORT` to override the port.

Sign in as Priya Raman. **Guided tour** covers onboarding, shift creation, timesheets, tips and expenses, compliance, and reporting with Iris Predicts. Choose **Start tour**, or expand a part to select a step. Each part introduces the workspace before you continue. Use **Reset demo data** in the account menu between runs, then reopen **Guided tour**. The reset affects all tabs on this local instance.

The cards follow your actions. **Create and send** opens the shift after Iris confirms the booking. Approving Ana’s corrected hours reopens her history. Use **Next** for talking points, or the arrows and progress bars to navigate. Moving between steps never submits, resets or rewinds data. **×** exits; **Guided tour** in the top bar reopens the agenda.

In Compliance, **Upload sample** shows Keisha’s replacement certificate, the details Iris reads and the simulated issuer check. The preview stays open for discussion. Close the profile or choose **Next** after verification. Returning to the step offers **Replay upload** without overwriting the saved verification. **Attest** moves the guide to Brandon’s saved I-9 record.

At Northside Ballpark, select the crew, add $25 parking to each timesheet and enter a $40 tip for one worker before approving the batch. Back at Compass, review **Iris Predicts**, ask for last week’s spend by agency and open the report to compare it with the 90-day view.

This mode omits bidding and paper scanning. **Rate Cards → Location** uses the same approved agencies as booking. Pending charges above the active card stay out of bulk approvals. **Use card rate** changes that timesheet only; the buyer reviews hours separately. **Workers → Documents** shows the recorded check or attestation, not a live external verification.

Run the rehearsal tests with `NEXT_PUBLIC_COMPASS_DEMO=1 DATABASE_URL='' TZ=America/Chicago npx tsx@4.23.16 --test tests/compass-demo.test.ts`.

## Verify

```bash
npm run check
npm audit --omit=dev
```

## Production

```bash
npm ci
npm run build
PORT=3000 npm start
```

Set `DATABASE_URL`, `IRIS_SESSION_SECRET` and `TZ=America/Chicago`, and optionally `IRIS_DEMO_PASSCODE`. Run exactly one instance: live updates and the scheduler are in-process. The tenant row's version check stops a second instance from overwriting changes it didn't see.

The health endpoint is available at `/api/health`.

## Demo data

- All data is fictional and generated on the server the first time a tenant loads.
- **Reset demo data** in the account menu regenerates the tenant for every connected device.
- Upload parsing and suggested fixes run in the browser; the server checks the reviewed file again before saving it.

## Deployment

Replit configuration is committed in `.replit`. The deployment is Autoscale capped at one machine, because live updates and the scheduler are in-process. Publishing uses a clean install and the Compass rehearsal build:

```bash
npm ci
npm run build:compass
npm run start:compass
```

The Compass build ignores `DATABASE_URL` and keeps the rehearsal tenant in server memory, so the deployment starts from fresh demo data whenever it scales to zero. To publish the regular Postgres-backed demo instead, set the deployment commands back to `npm run build` and `npm start`.
