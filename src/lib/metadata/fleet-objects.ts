/**
 * Fleet (Trail): lorries, tippers, mixers, route and omni buses and company cars. One vehicle
 * register with its documents, the routes buses run, crew (drivers and conductors), daily trips,
 * fuel and expenses, service schedules, tyres, workshop job cards and contracts. Drivers and
 * conductors are Employees, workshops and fuel stations are Vendors, trips are for Customers, and
 * money is Finance's: trips link to Invoices, workshop and credit costs to Vendor Bills. Nothing is
 * kept twice. The rules that use these objects are in src/lib/fleet.
 */
import { area, check, date, formula, link, money, multi, num, parent, pick, rollup, text, vals, where, withDefault, type StdField, type StdObject } from './field-helpers';

const notes = (label = 'Notes') => area('notes', label);

/** Days before a document or licence expires that it counts as expiring. Also in the formulas below. */
export const DOC_WARN_DAYS = 30;
/** A service is due soon this many km, days or engine hours before it falls due. */
export const SERVICE_WARN_KM = 500;
export const SERVICE_WARN_DAYS = 15;
export const SERVICE_WARN_HOURS = 25;
/** A tyre is due for change soon this many km before its life ends. */
export const TYRE_WARN_KM = 2000;

export const SERVICE_TYPES = ['Engine Oil', 'Gear Oil', 'Greasing', 'Tyre Rotation', 'Tyre Change', 'Brake Service', 'Battery', 'Clutch', 'Drum Service (Mixer)', 'Hydraulic / Body (Tipper)'];
/** Vehicle documents with an expiry date: field and what it is called on reminders. */
export const VEHICLE_DOCUMENTS: [field: string, label: string][] = [
  ['insuranceExpiry', 'Insurance'],
  ['fitnessExpiry', 'FC'],
  ['permitExpiry', 'Permit'],
  ['roadTaxExpiry', 'Road Tax'],
  ['pucExpiry', 'PUC'],
];

const DOC_FIELDS = VEHICLE_DOCUMENTS.map(([f]) => f);
const anyDoc = (test: (f: string) => string) => `OR(${DOC_FIELDS.map((f) => `AND(NOT(ISBLANK(${f})), ${test(f)})`).join(', ')})`;
/** True when any document has expired or expires within the warning days. */
export const DOCUMENTS_DUE = anyDoc((f) => `${f} - TODAY() <= ${DOC_WARN_DAYS}`);
const DOCUMENTS_DUE_OLD =
  'OR(AND(NOT(ISBLANK(insuranceExpiry)), insuranceExpiry - TODAY() <= 30), AND(NOT(ISBLANK(pucExpiry)), pucExpiry - TODAY() <= 30), AND(NOT(ISBLANK(fitnessExpiry)), fitnessExpiry - TODAY() <= 30))';
const DOCUMENT_STATUS = `IF(AND(${DOC_FIELDS.map((f) => `ISBLANK(${f})`).join(', ')}), "No Dates", IF(${anyDoc((f) => `${f} < TODAY()`)}, "Expired", IF(${DOCUMENTS_DUE}, "Expiring", "OK")))`;

/** "Overdue" once any of the measures has run out, "Due Soon" inside its warning, else "OK". */
const dueStatus = (measures: [left: string, warn: number][], unset: string) =>
  `IF(AND(${measures.map(([m]) => `ISBLANK(${m})`).join(', ')}), "${unset}", IF(OR(${measures.map(([m]) => `AND(NOT(ISBLANK(${m})), ${m} <= 0)`).join(', ')}), "Overdue", IF(OR(${measures
    .map(([m, w]) => `AND(NOT(ISBLANK(${m})), ${m} <= ${w})`)
    .join(', ')}), "Due Soon", "OK")))`;

export const FLEET_OBJECTS: StdObject[] = [
  {
    apiName: 'Vehicle',
    label: 'Vehicle',
    pluralLabel: 'Fleet',
    element: 'trail',
    icon: 'car',
    description: 'Lorries, buses and company vehicles with their driver, documents and running costs.',
    nameFieldLabel: 'Registration No.',
    defaultSharing: 'read',
    fields: [
      text('make', 'Make'),
      text('model', 'Model'),
      pick('vehicleType', 'Type', vals('Car', 'Two-wheeler', 'Three-wheeler', 'Van / Pickup', 'Truck', 'Bus', 'Forklift')),
      pick('fuelType', 'Fuel', vals('Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid')),
      link('driver', 'Driver / Assigned To', 'Employee', { relationshipLabel: 'Vehicles' }),
      pick('status', 'Status', withDefault('Active', 'Active', 'In Service', 'Idle'), { required: true, locked: true }),
      date('purchaseDate', 'Purchase Date'),
      money('purchaseCost', 'Purchase Cost'),
      num('odometer', 'Odometer (km)'),
      date('insuranceExpiry', 'Insurance Valid Until'),
      date('pucExpiry', 'PUC Valid Until'),
      date('fitnessExpiry', 'Fitness Certificate Until'),
      date('permitExpiry', 'Permit Valid Until'),
      text('fastag', 'FASTag ID'),
      formula('documentsDue', 'Document Expiring in 30 Days', DOCUMENTS_DUE, 'checkbox', { locked: true }),
      rollup('fuelCost', 'Fuel Cost', 'VehicleLog', 'vehicle', 'sum', 'amount', 'currency', [where('logType', 'Fuel')]),
      rollup('runningCost', 'Total Running Cost', 'VehicleLog', 'vehicle', 'sum', 'amount'),
      notes(),
    ],
    listColumns: ['name', 'vehicleType', 'make', 'model', 'driver', 'odometer', 'documentStatus', 'status'],
    highlights: ['vehicleType', 'driver', 'status', 'documentStatus'],
  },
  {
    apiName: 'FleetRoute',
    label: 'Route',
    pluralLabel: 'Routes',
    element: 'trail',
    icon: 'arrows',
    description: 'A route a bus or lorry runs every day: from, to, the distance and the trips a day.',
    nameFieldLabel: 'Route Name',
    defaultSharing: 'read',
    fields: [
      text('fromPlace', 'From', { required: true }),
      text('toPlace', 'To', { required: true }),
      pick('routeType', 'Service', vals('Route Bus', 'Omni Bus', 'Goods')),
      num('distanceKm', 'Distance, One Way (km)', 1, { required: true }),
      num('tripsPerDay', 'Trips a Day', 0, { required: true, settings: { precision: 18, scale: 0, defaultValue: 2 }, helpText: 'One-way runs a day: a bus that goes and comes back three times makes 6 trips.' }),
      formula('dailyKm', 'Km a Day', 'ROUND(BLANKVALUE(distanceKm, 0) * BLANKVALUE(tripsPerDay, 0), 1)', 'number', { locked: true, settings: { scale: 1 } }),
      rollup('vehicleCount', 'Vehicles on Route', 'Vehicle', 'route', 'count', undefined, 'number'),
      notes(),
    ],
    listColumns: ['name', 'fromPlace', 'toPlace', 'routeType', 'distanceKm', 'tripsPerDay', 'dailyKm'],
    highlights: ['fromPlace', 'toPlace', 'tripsPerDay', 'dailyKm'],
  },
  {
    apiName: 'VehicleCrew',
    label: 'Crew Member',
    pluralLabel: 'Crew',
    element: 'trail',
    icon: 'users',
    description: 'The drivers, conductors and helpers who work a vehicle. A bus can have several; a person can work several buses.',
    nameFieldLabel: 'Crew No.',
    autoNumber: 'CRW-{00000}',
    fields: [
      parent('vehicle', 'Vehicle', 'Vehicle', 'Crew'),
      link('employee', 'Employee', 'Employee', { required: true, relationshipLabel: 'Vehicles Worked' }),
      pick('role', 'Role', withDefault('Driver', 'Driver', 'Conductor', 'Cleaner / Helper'), { required: true }),
      date('fromDate', 'On This Vehicle Since'),
      date('toDate', 'Until'),
      check('isActive', 'Active', { settings: { defaultValue: true } }),
    ],
    listColumns: ['name', 'vehicle', 'employee', 'role', 'fromDate', 'isActive'],
    highlights: ['vehicle', 'employee', 'role', 'isActive'],
  },
  {
    apiName: 'FleetTrip',
    label: 'Trip',
    pluralLabel: 'Trips',
    element: 'trail',
    icon: 'map-pin',
    description: 'A day’s run of a vehicle: route or site, loads or trips, odometer, and what it earned. One entry per vehicle per day or shift.',
    nameFieldLabel: 'Trip No.',
    autoNumber: 'TRP-{000000}',
    fields: [
      parent('vehicle', 'Vehicle', 'Vehicle', 'Trips'),
      date('tripDate', 'Date', { required: true }),
      link('driver', 'Driver', 'Employee', { relationshipLabel: 'Trips Driven', helpText: 'Left blank, the vehicle’s driver.' }),
      check('actingDriver', 'Acting Driver', { locked: true, helpText: 'Ticked when someone other than the vehicle’s own driver drove.' }),
      link('conductor', 'Conductor', 'Employee', { relationshipLabel: 'Trips as Conductor' }),
      pick('tripType', 'Trip Type', withDefault('Delivery', 'Delivery', 'Passenger Service', 'Return Empty', 'Site Shift', 'Maintenance Run')),
      link('route', 'Route', 'FleetRoute', { relationshipLabel: 'Trips', helpText: 'Left blank, the vehicle’s route.' }),
      text('fromPlace', 'From'),
      text('toPlace', 'To / Site'),
      link('customer', 'Customer', 'Customer', { relationshipLabel: 'Trips' }),
      num('loads', 'Loads / Trips', 0, { settings: { precision: 18, scale: 0, defaultValue: 1 } }),
      num('quantity', 'Quantity (m³ / Tonnes)', 2),
      num('openingOdometer', 'Opening Odometer (km)'),
      num('closingOdometer', 'Closing Odometer (km)'),
      formula('kmRun', 'Km Run', 'IF(OR(ISBLANK(openingOdometer), ISBLANK(closingOdometer)), 0, closingOdometer - openingOdometer)', 'number', { locked: true }),
      num('closingHours', 'Hour Meter at Close (hrs)', 1, { helpText: 'For machines that are serviced by engine hours.' }),
      money('revenue', 'Revenue / Collection'),
      link('invoice', 'Invoice', 'Invoice', { relationshipLabel: 'Trips Billed', helpText: 'The invoice in Finance that bills this trip.' }),
      notes('Remarks'),
    ],
    listColumns: ['name', 'tripDate', 'vehicle', 'driver', 'toPlace', 'loads', 'kmRun', 'revenue'],
    highlights: ['vehicle', 'driver', 'tripDate', 'kmRun'],
  },
  {
    apiName: 'VehicleLog',
    label: 'Vehicle Log',
    pluralLabel: 'Vehicle Logs',
    element: 'trail',
    icon: 'gauge',
    description: 'Fuel, service, tolls, challans and other costs for a vehicle.',
    nameFieldLabel: 'Log No.',
    autoNumber: 'VL-{000000}',
    fields: [
      parent('vehicle', 'Vehicle', 'Vehicle', 'Logs'),
      pick('logType', 'Type', vals('Fuel', 'Service', 'Repair', 'Tyres', 'Toll / FASTag', 'Insurance', 'Challan / Fine', 'Other'), { required: true }),
      date('logDate', 'Date', { required: true }),
      num('odometer', 'Odometer (km)'),
      num('litres', 'Litres / kWh', 2),
      money('amount', 'Amount', { required: true }),
      link('driver', 'Driver', 'Employee', { relationshipLabel: 'Vehicle Logs' }),
      link('vendor', 'Vendor', 'Vendor', { relationshipLabel: 'Vehicle Logs' }),
      text('billNumber', 'Bill No.'),
      text('description', 'Details'),
    ],
    listColumns: ['name', 'vehicle', 'logType', 'logDate', 'amount', 'odometer'],
    highlights: ['vehicle', 'logType', 'amount'],
  },
  {
    apiName: 'ServiceSchedule',
    label: 'Service Schedule',
    pluralLabel: 'Service Schedules',
    element: 'trail',
    icon: 'calendar-clock',
    description: 'One kind of service on one vehicle: when it was last done, how often it is due, and when it is due next.',
    nameFieldLabel: 'Schedule No.',
    autoNumber: 'SVC-{00000}',
    fields: [
      parent('vehicle', 'Vehicle', 'Vehicle', 'Service Schedules'),
      pick('serviceType', 'Service', vals(...SERVICE_TYPES), { required: true }),
      date('lastDoneDate', 'Last Done On'),
      num('lastDoneOdometer', 'Last Done at (km)'),
      num('lastDoneHours', 'Last Done at (hrs)', 1),
      num('intervalKm', 'Every (km)'),
      num('intervalDays', 'Every (Days)'),
      num('intervalHours', 'Every (Engine Hours)'),
      num('currentOdometer', 'Odometer Now (km)', 0, { locked: true }),
      num('currentHours', 'Hour Meter Now (hrs)', 1, { locked: true }),
      formula('nextDueKm', 'Next Due at (km)', 'IF(OR(ISBLANK(lastDoneOdometer), BLANKVALUE(intervalKm, 0) = 0), NULL, lastDoneOdometer + intervalKm)', 'number', { locked: true }),
      formula('nextDueDate', 'Next Due On', 'IF(OR(ISBLANK(lastDoneDate), BLANKVALUE(intervalDays, 0) = 0), NULL, lastDoneDate + intervalDays)', 'date', { locked: true }),
      formula('nextDueHours', 'Next Due at (hrs)', 'IF(OR(ISBLANK(lastDoneHours), BLANKVALUE(intervalHours, 0) = 0), NULL, lastDoneHours + intervalHours)', 'number', { locked: true, settings: { scale: 1 } }),
      formula('kmRemaining', 'Km Left', 'IF(OR(ISBLANK(nextDueKm), ISBLANK(currentOdometer)), NULL, nextDueKm - currentOdometer)', 'number', { locked: true }),
      formula('daysRemaining', 'Days Left', 'IF(ISBLANK(nextDueDate), NULL, nextDueDate - TODAY())', 'number', { locked: true }),
      formula('hoursRemaining', 'Hours Left', 'IF(OR(ISBLANK(nextDueHours), ISBLANK(currentHours)), NULL, nextDueHours - currentHours)', 'number', { locked: true, settings: { scale: 1 } }),
      formula(
        'status',
        'Status',
        dueStatus(
          [
            ['kmRemaining', SERVICE_WARN_KM],
            ['daysRemaining', SERVICE_WARN_DAYS],
            ['hoursRemaining', SERVICE_WARN_HOURS],
          ],
          'Not Set',
        ),
        'text',
        { locked: true },
      ),
      link('workshop', 'Usual Workshop', 'Vendor', { relationshipLabel: 'Service Schedules' }),
      notes(),
    ],
    listColumns: ['name', 'vehicle', 'serviceType', 'lastDoneDate', 'nextDueKm', 'nextDueDate', 'kmRemaining', 'status'],
    highlights: ['vehicle', 'serviceType', 'nextDueDate', 'status'],
  },
  {
    apiName: 'VehicleTyre',
    label: 'Tyre',
    pluralLabel: 'Tyres',
    element: 'trail',
    icon: 'target',
    description: 'One tyre on a vehicle: where it is fitted, when it was changed and the km it is good for.',
    nameFieldLabel: 'Tyre No. / Serial',
    fields: [
      parent('vehicle', 'Vehicle', 'Vehicle', 'Tyres'),
      pick(
        'position',
        'Position',
        vals('Front Left', 'Front Right', 'Rear Left Outer', 'Rear Left Inner', 'Rear Right Outer', 'Rear Right Inner', 'Middle Left Outer', 'Middle Left Inner', 'Middle Right Outer', 'Middle Right Inner', 'Lift Axle Left', 'Lift Axle Right', 'Spare'),
        { required: true },
      ),
      text('brand', 'Brand / Size'),
      pick('tyreKind', 'Kind', withDefault('New', 'New', 'Retread')),
      date('fittedOn', 'Changed On', { required: true }),
      num('fittedOdometer', 'Changed at (km)'),
      num('lifeKm', 'Change After (km)', 0, { helpText: 'How many km this tyre should run before it is changed.' }),
      money('cost', 'Cost'),
      date('removedOn', 'Removed On', { helpText: 'Filled when the tyre comes off. Add the new tyre as a new record.' }),
      num('currentOdometer', 'Odometer Now (km)', 0, { locked: true }),
      formula('kmRun', 'Km Run', 'IF(OR(ISBLANK(fittedOdometer), ISBLANK(currentOdometer)), NULL, MAX(currentOdometer - fittedOdometer, 0))', 'number', { locked: true }),
      formula('kmLeft', 'Km Left', 'IF(OR(ISBLANK(kmRun), BLANKVALUE(lifeKm, 0) = 0), NULL, lifeKm - kmRun)', 'number', { locked: true }),
      formula('status', 'Status', `IF(NOT(ISBLANK(removedOn)), "Removed", IF(ISBLANK(kmLeft), "Not Set", IF(kmLeft <= 0, "Change Now", IF(kmLeft <= ${TYRE_WARN_KM}, "Change Soon", "OK"))))`, 'text', { locked: true }),
      notes(),
    ],
    listColumns: ['name', 'vehicle', 'position', 'fittedOn', 'fittedOdometer', 'lifeKm', 'kmLeft', 'status'],
    highlights: ['vehicle', 'position', 'kmLeft', 'status'],
  },
  {
    apiName: 'WorkshopJob',
    label: 'Workshop Job Card',
    pluralLabel: 'Workshop Job Cards',
    element: 'trail',
    icon: 'clipboard-check',
    description: 'A vehicle’s visit to a workshop: the work asked for, parts and labour, and the final bill. The bill is paid in Finance.',
    nameFieldLabel: 'Job Card No.',
    autoNumber: 'WJC-{00000}',
    fields: [
      parent('vehicle', 'Vehicle', 'Vehicle', 'Workshop Job Cards'),
      link('workshop', 'Workshop', 'Vendor', { required: true, relationshipLabel: 'Workshop Job Cards' }),
      link('driver', 'Driver', 'Employee', { relationshipLabel: 'Workshop Job Cards' }),
      pick('status', 'Status', withDefault('In Workshop', 'In Workshop', 'Closed', 'Cancelled'), { required: true, locked: true }),
      date('dateIn', 'Date In', { required: true }),
      date('promisedDate', 'Promised Date Out'),
      date('dateOut', 'Date Out'),
      num('odometer', 'Odometer (km)'),
      num('hourMeter', 'Hour Meter (hrs)', 1),
      area('problem', 'Problem / Work Requested'),
      multi('servicesDone', 'Services Done', vals(...SERVICE_TYPES), { helpText: 'On closing the card, these service schedules of the vehicle restart from the date out and this odometer.' }),
      rollup('partsTotal', 'Parts & Work', 'WorkshopJobLine', 'workshopJob', 'sum', 'amount'),
      money('labourCharges', 'Labour Charges'),
      formula('finalBill', 'Final Bill', 'BLANKVALUE(partsTotal, 0) + BLANKVALUE(labourCharges, 0)', 'currency', { locked: true }),
      text('billNumber', 'Workshop Bill No.'),
      link('vendorBill', 'Vendor Bill', 'VendorBill', { relationshipLabel: 'Workshop Job Cards', helpText: 'The bill in Finance, where it is paid and followed up.' }),
      notes('Remarks'),
    ],
    listColumns: ['name', 'vehicle', 'workshop', 'dateIn', 'promisedDate', 'finalBill', 'vendorBill', 'status'],
    highlights: ['vehicle', 'workshop', 'status', 'finalBill'],
  },
  {
    apiName: 'WorkshopJobLine',
    label: 'Part / Work',
    pluralLabel: 'Parts & Work',
    element: 'trail',
    icon: 'list-checks',
    description: 'A part fitted or a job done on a workshop job card.',
    nameFieldLabel: 'Part / Work',
    fields: [
      parent('workshopJob', 'Workshop Job Card', 'WorkshopJob', 'Parts & Work'),
      num('quantity', 'Qty', 2, { required: true, settings: { precision: 18, scale: 2, defaultValue: 1 } }),
      money('rate', 'Rate', { required: true }),
      formula('amount', 'Amount', 'ROUND(BLANKVALUE(quantity, 0) * BLANKVALUE(rate, 0), 2)', 'currency', { locked: true }),
      text('remarks', 'Remarks'),
    ],
    listColumns: ['name', 'workshopJob', 'quantity', 'rate', 'amount'],
    highlights: ['workshopJob', 'quantity', 'rate', 'amount'],
  },
  {
    apiName: 'FleetContract',
    label: 'Fleet Contract',
    pluralLabel: 'Fleet Contracts',
    element: 'trail',
    icon: 'file',
    description: 'Leases, insurance, fuel cards and service contracts of a vehicle, with their recurring cost.',
    nameFieldLabel: 'Contract No.',
    autoNumber: 'FC-{00000}',
    fields: [
      parent('vehicle', 'Vehicle', 'Vehicle', 'Contracts'),
      pick('contractType', 'Type', withDefault('Leasing', 'Leasing', 'Insurance', 'Fuel Card', 'Service Contract', 'Rental'), { required: true }),
      link('vendor', 'Vendor', 'Vendor', { relationshipLabel: 'Fleet Contracts' }),
      date('startDate', 'Start', { required: true }),
      date('endDate', 'End'),
      money('recurringCost', 'Recurring Cost'),
      pick('frequency', 'Every', withDefault('Month', 'Month', 'Quarter', 'Year', 'One-time')),
      money('activationCost', 'One-time Cost'),
      pick('status', 'Status', withDefault('Running', 'Running', 'Expired', 'Closed'), { required: true, locked: true }),
      text('cardNumber', 'Card / Policy No.'),
      notes(),
    ],
    listColumns: ['name', 'vehicle', 'contractType', 'startDate', 'endDate', 'recurringCost', 'status'],
    highlights: ['vehicle', 'contractType', 'recurringCost', 'status'],
  },
];

export const FLEET_OBJECT_NAMES = FLEET_OBJECTS.map((o) => o.apiName);

/**
 * Fields Fleet adds to objects that existed before it: the vehicle's registration, route, tyres and
 * running figures, what a fuel fill or expense needs, and the licence of a driver or conductor.
 */
export const FLEET_FIELD_ADDITIONS: Record<string, StdField[]> = {
  FleetRoute: [
    area('stops', 'Stops in Between', {
      settings: { lines: 6 },
      helpText: 'One stop per line, in order from the start. Add its distance from the start after a comma, e.g. "Katpadi, 8". Shown on the route map.',
    }),
  ],
  Vehicle: [
    date('registrationDate', 'Registration Date'),
    text('rcOwner', 'RC Owner Name'),
    text('engineNumber', 'Engine No.'),
    num('capacity', 'Capacity', 2),
    pick('capacityUnit', 'Capacity In', vals('m³', 'Tonnes', 'Litres', 'Seats')),
    date('roadTaxExpiry', 'Road Tax Paid Until'),
    check('gps', 'GPS Fitted'),
    link('route', 'Route', 'FleetRoute', { relationshipLabel: 'Vehicles' }),
    num('tyreCount', 'Number of Tyres'),
    num('hourMeter', 'Hour Meter (hrs)', 1),
    formula('documentStatus', 'Document Status', DOCUMENT_STATUS, 'text', { locked: true }),
    rollup('kmRun', 'Km Run', 'FleetTrip', 'vehicle', 'sum', 'kmRun', 'number'),
    rollup('loads', 'Loads / Trips', 'FleetTrip', 'vehicle', 'sum', 'loads', 'number'),
    rollup('revenue', 'Revenue', 'FleetTrip', 'vehicle', 'sum', 'revenue'),
    rollup('fuelLitres', 'Fuel Filled (Litres)', 'VehicleLog', 'vehicle', 'sum', 'litres', 'number', [where('logType', 'Fuel')]),
    formula('mileage', 'Mileage (km/L)', 'IF(BLANKVALUE(fuelLitres, 0) = 0, NULL, ROUND(BLANKVALUE(kmRun, 0) / fuelLitres, 2))', 'number', { locked: true, settings: { scale: 2 } }),
    formula('profit', 'Profit', 'BLANKVALUE(revenue, 0) - BLANKVALUE(runningCost, 0)', 'currency', { locked: true }),
    formula('costPerKm', 'Cost per Km', 'IF(BLANKVALUE(kmRun, 0) = 0, NULL, ROUND(BLANKVALUE(runningCost, 0) / kmRun, 2))', 'currency', { locked: true }),
  ],
  VehicleLog: [
    money('ratePerLitre', 'Rate per Litre', { helpText: 'For fuel: the amount is worked out from litres and rate when left blank.' }),
    check('fullTank', 'Full Tank'),
    link('vendorBill', 'Vendor Bill', 'VendorBill', { relationshipLabel: 'Vehicle Logs', helpText: 'The bill in Finance when this cost is bought on credit.' }),
    link('workshopJob', 'Workshop Job Card', 'WorkshopJob', { relationshipLabel: 'Expense Logged', locked: true }),
  ],
  Employee: [
    text('licenceNumber', 'Driving / Conductor Licence No.'),
    pick('licenceType', 'Licence Type', vals('LMV', 'LMV-TR', 'HMV', 'HGMV', 'HPMV', 'Transport', 'Conductor')),
    date('licenceExpiry', 'Licence Valid Until'),
    money('dailyBata', 'Bata per Day'),
    formula('licenceStatus', 'Licence Status', `IF(ISBLANK(licenceExpiry), "", IF(licenceExpiry < TODAY(), "Expired", IF(licenceExpiry - TODAY() <= ${DOC_WARN_DAYS}, "Expiring", "OK")))`, 'text', { locked: true }),
  ],
};

export const FLEET_PICKLIST_ADDITIONS: { object: string; field: string; values: string[] }[] = [
  { object: 'Vehicle', field: 'vehicleType', values: ['Route Bus', 'Omni Bus', 'Transit Mixer', 'Tipper', 'Taurus Tipper', 'Open Body / Platform', 'Water Tanker', 'Boom Pump', 'Excavator / JCB', 'Crane'] },
  { object: 'VehicleLog', field: 'logType', values: ['Driver Bata', 'Spare Parts', 'RTO / Permit'] },
];

export const FLEET_FORMULA_UPDATES: { object: string; field: string; from: string; to: string }[] = [{ object: 'Vehicle', field: 'documentsDue', from: DOCUMENTS_DUE_OLD, to: DOCUMENTS_DUE }];

/** Dropdown values that are no longer standard: taken off the field (and so off its path) in workspaces that still have them. */
export const FLEET_PICKLIST_REMOVALS: { object: string; field: string; values: string[] }[] = [{ object: 'Vehicle', field: 'status', values: ['Sold', 'Requested', 'Ordered'] }];
