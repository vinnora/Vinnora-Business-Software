# Fleet app: where it stands and the next steps in VS Code

Fleet is the sixth standard app (element **Trail**, key `fleet`). It covers goods fleets (transit
mixers, tippers, Taurus tippers) and private buses in Tamil Nadu (route bus, omni bus). This file
lists what is already in the code and the steps that remain, in the order to do them.

## 1. Open and run

```bash
npm install
npm run dev
```

`METADATA_VERSION` is now 14. The first request of an existing workspace installs the Fleet app, its
objects, the new fields on Vehicle, Vehicle Log and Employee, and the Fleet Manager profile
(`installStandardApps` in `src/lib/metadata/seed.ts`). Then open `/app/fleet`.

Check before you continue:

```bash
npx tsc --noEmit
npm run lint
```

Both pass on the current code. Nothing here has been run in a browser yet: do the manual test in
step 2 first.

## 2. Manual test (do this first)

1. Sign in to an existing workspace: Fleet appears in the app switcher; People no longer has the
   Fleet and Fleet Contracts tabs or the Fleet view.
2. Add a Route (Vellore to Chittoor, 60 km, 4 trips a day): Km a Day shows 240.
3. Add a Vehicle (type Route Bus), set its route, insurance, FC, permit and road tax dates.
   Set one date inside 30 days: Document Status reads Expiring and Home shows it in red.
4. Add two Crew members (a driver and a conductor) to the bus. Put a licence expiry on the driver.
5. Add a Trip with only the vehicle and date: driver, route, from, to, trips, opening and closing
   odometer fill in; the vehicle's odometer moves.
6. Add a Vehicle Log of type Fuel with litres and rate: the amount is worked out.
7. Add a Service Schedule (Engine Oil, every 15,000 km / 180 days) and a Tyre (change after
   40,000 km): Km Left follows the vehicle's odometer after the next trip.
8. Add a Workshop Job Card, add Parts & Work lines, tick Services Done, set it to Closed: the vehicle
   goes In Service then back to Active, the ticked schedules restart, and one Vehicle Log carries
   the final bill.
9. Sign up a new workspace with only Fleet chosen and repeat steps 2 to 5.

## 3. What is in the code now

| Area | File |
| --- | --- |
| Objects, fields, formulas, thresholds | `src/lib/metadata/fleet-objects.ts` |
| App, tabs, quick-create | `STANDARD_APPS` in `src/lib/metadata/standard-objects.ts` |
| Catalogue, theme, scope, price, sign-up goal | `src/lib/app-catalog.ts`, `elements.ts`, `app-scope.ts`, `pricing.ts`, `app-suggest.ts` |
| Upgrade of existing workspaces, Fleet Manager profile | `src/lib/metadata/seed.ts` |
| Save rules | `src/lib/fleet/rules.ts` (called from `src/lib/crm/hooks.ts`) |
| Odometer copy, hand-over, daily run, costs | `src/lib/fleet/core.ts` (was `src/lib/hr/fleet.ts`) |
| Home dashboard | `src/lib/fleet/home.ts` (called from `appHome`) |
| Fleet Overview page: Renewals, Vehicle summary | `src/app/app/[app]/fleet/page.tsx` |
| Costs CSV | `src/app/api/fleet/costs/route.ts` (was `/api/hr/fleet-costs`) |

Objects (all element `trail`):

- **Vehicle** (existing, moved from People): plus registration date, RC owner, engine no.,
  capacity, road tax date, GPS, route, number of tyres, hour meter, Document Status, and totals of
  km, loads, revenue, fuel litres, mileage, profit and cost per km.
- **Route** (`FleetRoute`): from, to, distance, trips a day, km a day.
- **Crew Member** (`VehicleCrew`): vehicle, employee, role (Driver, Conductor, Cleaner / Helper).
- **Trip** (`FleetTrip`): the mileage log and the driver daily slip.
- **Vehicle Log** (existing): fuel and every expense; plus rate per litre, full tank, links to the
  workshop job card and to a Finance vendor bill.
- **Service Schedule**, **Tyre** (`VehicleTyre`), **Workshop Job Card** (`WorkshopJob`) with
  **Parts & Work** lines, **Fleet Contract** (existing).
- **Employee** (People's object): licence no., type, expiry, Licence Status, bata per day.

Money is Finance's. Fleet holds no payments: a Trip links to an Invoice, a Workshop Job Card and a
Vehicle Log link to a Vendor Bill. Workshop payment follow-up is the vendor bill's payments plus
follow-ups on the job card.

## 4. Next steps, in order

### Step A. Vehicle 360° panel
Opening a vehicle already lists its Trips, Logs, Crew, Service Schedules, Tyres, Workshop Job Cards
and Contracts as related lists, and its totals as fields. Add a summary on top.

1. Create `src/components/fleet/record-extras.tsx` with `FleetPanels({ object, id, appHref })`,
   following `HrPanels` in `src/components/hr/record-extras.tsx`.
2. For `Vehicle` show: this financial year's km, km/L, revenue, expenses and profit (use `running`,
   `mileage`, `expenses` from `src/lib/fleet/home.ts`); each document with its expiry, red when
   inside `DOC_WARN_DAYS`; active crew with licence expiry; services and tyres due (`dueItems`);
   invoices of its trips.
3. Move the Vehicle cost panel and Hand over button out of `HrPanels` / `HrButtons` into it.
4. Render it in `src/app/app/[app]/[object]/[id]/page.tsx` next to the other `*Panels`.
5. For `Employee` add a small panel: vehicles worked (crew rows), trips this month, licence status.

### Step B. Finance bridge
1. `src/lib/fleet/actions.ts` (`'use server'`): `billWorkshopJob(appHref, jobId)` creates a
   `VendorBill` for the workshop from the job card's final bill and sets `WorkshopJob.vendorBill`
   and the logged `VehicleLog.vendorBill`. Follow `run` / `bad` in `src/lib/hr/actions.ts`.
2. `invoiceTrips(appHref, customerId, tripIds)` creates one `Invoice` with a line per trip and sets
   `FleetTrip.invoice`. Skip trips that already have one.
3. Buttons: "Create vendor bill" on a closed job card without a bill; "Invoice trips" on Customer.
4. Hide both when the workspace has no Finance (`appSubscribed` in `src/lib/pricing.ts`).
5. Decide whether fuel bought on credit should raise vendor bills per fill or one bill per month
   per fuel station (a list action on Vehicle Logs).

### Step C. Fleet Overview: remaining views
Add to `VIEWS` in `src/app/app/[app]/fleet/page.tsx`:
- `monthly`: financial-year months with km, loads, diesel, km/L, revenue, expenses by log type,
  profit, cost per km, margin.
- `crew`: every driver and conductor with their vehicles, trips and km this month, licence expiry.
- `planner`: renewals grouped by month for the next 12 months (the monthly renewal planner sheet).

### Step D. Settings for the thresholds
`DOC_WARN_DAYS`, `SERVICE_WARN_KM`, `SERVICE_WARN_DAYS`, `SERVICE_WARN_HOURS`, `TYRE_WARN_KM`
(`fleet-objects.ts`) and `LOW_MILEAGE` (`fleet/home.ts`) are constants, and the same numbers are
inside the status formulas. To make them editable, add `/setup/fleet`, store them in
`orgs.settings.fleet`, and expose them to formulas as `$Org.*` globals in `orgGlobals`
(`src/lib/data/records.ts`).

### Step E. Sample data and printing
1. Sample fleet in `src/lib/crm/sample-data.ts`: 3 buses on 2 routes, 3 lorries, 6 crew, a month of
   trips and fuel, schedules and tyres, one open job card.
2. Print templates for the Driver Daily Slip and the Workshop Job Card
   (`src/lib/templates/documents.ts`), only if paper is still wanted.

### Step F. Review before release
- Price in `APP_PRICES.fleet` (`src/lib/pricing.ts`) is a placeholder: Growth ₹599 / ₹449,
  Scale ₹1,299 / ₹999. The Complete Suite combo now means six apps.
- Element colour `trail` in `src/lib/elements.ts` (olive green `#5B8C1F`).
- People keeps company-car features (hand-over, perquisite, car on an offer) but manages vehicles
  in Fleet. A People-only plan has no Vehicle tab: decide whether that is acceptable.
- Vehicle status "In Service" stands for "Under Repair" from the sheet.
