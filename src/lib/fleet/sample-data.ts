/**
 * Sample fleet for trying the Fleet app: three buses on Tamil Nadu routes and four lorries, with
 * crew, five weeks of trips, diesel and expenses, service schedules, tyres, workshop job cards and
 * contracts. Dated around today, with a few renewals, services and tyres due so the Home page has
 * something in red. Loaded through the sample-data loader (src/lib/crm/sample-data.ts). Server-only.
 */
type Values = Record<string, unknown>;
/** Creates one record and returns its id, or null when it could not be saved. */
type Make = (api: string, values: Values) => Promise<string | null>;

export const FLEET_SAMPLE_OBJECTS = ['Vehicle', 'FleetRoute', 'VehicleCrew', 'FleetTrip', 'VehicleLog', 'ServiceSchedule', 'VehicleTyre', 'WorkshopJob', 'WorkshopJobLine', 'FleetContract'];

const DAYS = 35;
const TYRE_POSITIONS = ['Front Left', 'Front Right', 'Rear Left Outer', 'Rear Left Inner', 'Rear Right Outer', 'Rear Right Inner'];

/** The same "random" numbers every time, so the sample looks the same in every workspace. */
function seeded(seed: number) {
  let s = seed;
  return (min: number, max: number) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return min + Math.floor((s / 2147483648) * (max - min + 1));
  };
}

interface SampleVehicle {
  reg: string;
  type: string;
  make: string;
  model: string;
  year: number;
  /** Odometer five weeks ago. */
  odometer: number;
  kmpl: number;
  route?: number;
  driver: number;
  conductor?: number;
  status?: string;
  capacity?: number;
  unit?: string;
  seats?: number;
  tyres: number;
  /** Days from today each document expires: insurance, FC, permit, road tax, PUC. */
  docs: [number, number, number, number, number];
}

const ROUTES = [
  { name: 'Vellore – Chittoor', fromPlace: 'Vellore', toPlace: 'Chittoor', routeType: 'Route Bus', distanceKm: 60, tripsPerDay: 6, stops: 'Katpadi, 8\nTN–AP Border, 32', fare: 4200 },
  { name: 'Dharmapuri – Salem', fromPlace: 'Dharmapuri', toPlace: 'Salem', routeType: 'Route Bus', distanceKm: 66, tripsPerDay: 6, stops: 'Thoppur, 24\nOmalur, 50', fare: 4600 },
  { name: 'Chennai – Coimbatore (Night Service)', fromPlace: 'Chennai', toPlace: 'Coimbatore', routeType: 'Omni Bus', distanceKm: 505, tripsPerDay: 1, stops: 'Vellore, 140\nKrishnagiri, 255\nSalem, 340\nErode, 405\nTiruppur, 455', fare: 46000 },
];

const CREW = [
  { name: 'Murugan K', code: 'FLT-D01', designation: 'Driver', joined: -2100, licence: 'TN23 20110004521', type: 'HPMV', expires: 12, bata: 900 },
  { name: 'Senthil Kumar R', code: 'FLT-D02', designation: 'Driver', joined: -1500, licence: 'TN29 20140011873', type: 'HPMV', expires: -5, bata: 900 },
  { name: 'Arumugam P', code: 'FLT-D03', designation: 'Driver', joined: -900, licence: 'TN01 20160027764', type: 'HPMV', expires: 640, bata: 1200 },
  { name: 'Velu S', code: 'FLT-D04', designation: 'Driver', joined: -1250, licence: 'TN23 20120009310', type: 'HGMV', expires: 410, bata: 1000 },
  { name: 'Ramesh B', code: 'FLT-D05', designation: 'Driver', joined: -600, licence: 'TN23 20180031245', type: 'HGMV', expires: 880, bata: 1000 },
  { name: 'Kannan M', code: 'FLT-D06', designation: 'Driver', joined: -320, licence: 'TN30 20190040012', type: 'HGMV', expires: 1200, bata: 1000 },
  { name: 'Prakash V', code: 'FLT-C01', designation: 'Conductor', joined: -1100, licence: 'TN23 C 2015 00872', type: 'Conductor', expires: 25, bata: 700 },
  { name: 'Suresh N', code: 'FLT-C02', designation: 'Conductor', joined: -450, licence: 'TN29 C 2019 01455', type: 'Conductor', expires: 300, bata: 700 },
  { name: 'Mani T', code: 'FLT-H01', designation: 'Cleaner', joined: -200, licence: '', type: '', expires: 0, bata: 500 },
];

const VEHICLES: SampleVehicle[] = [
  { reg: 'TN23 AB 1234', type: 'Route Bus', make: 'Ashok Leyland', model: 'Viking', year: 2019, odometer: 412000, kmpl: 4.8, route: 0, driver: 0, conductor: 6, seats: 52, tyres: 6, docs: [8, 200, 400, 90, 150] },
  { reg: 'TN29 CD 5678', type: 'Route Bus', make: 'Tata', model: 'Starbus 1512', year: 2020, odometer: 298500, kmpl: 4.5, route: 1, driver: 1, conductor: 7, seats: 54, tyres: 6, docs: [220, -3, 310, 45, 60] },
  { reg: 'TN01 EF 9012', type: 'Omni Bus', make: 'Volvo', model: '9600 Sleeper', year: 2022, odometer: 186200, kmpl: 3.6, route: 2, driver: 2, seats: 36, tyres: 6, docs: [140, 260, 25, 180, 95] },
  { reg: 'TN23 TM 4501', type: 'Transit Mixer', make: 'BharatBenz', model: '3528C', year: 2021, odometer: 120350, kmpl: 3.2, driver: 3, capacity: 7, unit: 'm³', tyres: 10, docs: [330, 170, 210, 75, 120] },
  { reg: 'TN23 TP 7702', type: 'Tipper', make: 'Tata', model: 'Signa 2823.K', year: 2020, odometer: 143700, kmpl: 4.0, driver: 4, capacity: 16, unit: 'Tonnes', tyres: 10, docs: [95, 130, 280, 200, 40] },
  { reg: 'TN23 TP 7703', type: 'Tipper', make: 'Tata', model: 'Signa 2823.K', year: 2018, odometer: 231900, kmpl: 2.2, driver: 5, capacity: 16, unit: 'Tonnes', tyres: 10, docs: [180, 75, 150, 110, 210] },
  { reg: 'TN23 TT 3310', type: 'Taurus Tipper', make: 'Ashok Leyland', model: '2820', year: 2017, odometer: 305400, kmpl: 3.4, driver: 5, status: 'Idle', capacity: 20, unit: 'Tonnes', tyres: 12, docs: [60, 300, 120, 35, 20] },
];

const SITES = ['Site 1, Arcot', 'Site 2, Walajapet', 'Site 3, Sholinghur', 'Site 4, Katpadi', 'Site 5, Gudiyatham'];

export async function loadFleetSample({ make, fast, day, orgName }: { make: Make; /** Saves without the fleet rules: for the trips and logs, whose every value is given here. */ fast: Make; day: (n: number) => string; orgName: string }) {
  const rnd = seeded(20261218);

  const workshops = [
    await make('Vendor', { name: 'Sri Murugan Auto Works', supplies: ['Services'], contactPerson: 'Murugesan', phone: '9000050101', addressCity: 'Vellore', addressState: 'Tamil Nadu' }),
    await make('Vendor', { name: 'Salem Diesel Service Centre', supplies: ['Services'], contactPerson: 'Rajendran', phone: '9000050102', addressCity: 'Salem', addressState: 'Tamil Nadu' }),
  ];
  const bunks = [
    await make('Vendor', { name: 'Indian Oil Bunk, Katpadi', supplies: ['Consumables'], phone: '9000050103', addressCity: 'Vellore', addressState: 'Tamil Nadu' }),
    await make('Vendor', { name: 'HP Fuel Station, Ranipet', supplies: ['Consumables'], phone: '9000050104', addressCity: 'Ranipet', addressState: 'Tamil Nadu' }),
  ];
  const insurer = await make('Vendor', { name: 'United India Insurance, Vellore', supplies: ['Services'], phone: '9000050105', addressCity: 'Vellore', addressState: 'Tamil Nadu' });
  const customers = [
    await make('Customer', { name: 'Sakthi Constructions', customerType: 'Customer', industry: 'Real Estate & Construction', phone: '9000050201', billingCity: 'Vellore', billingState: 'Tamil Nadu' }),
    await make('Customer', { name: 'KPR Ready Mix Concrete', customerType: 'Customer', industry: 'Real Estate & Construction', phone: '9000050202', billingCity: 'Ranipet', billingState: 'Tamil Nadu' }),
  ];

  const crew: (string | null)[] = [];
  for (const [i, c] of CREW.entries()) {
    crew.push(
      await make('Employee', {
        name: c.name,
        employeeCode: c.code,
        designation: c.designation,
        status: 'Active',
        dateOfJoining: day(c.joined),
        mobile: `90000503${String(i + 1).padStart(2, '0')}`,
        licenceNumber: c.licence || undefined,
        licenceType: c.type || undefined,
        licenceExpiry: c.licence ? day(c.expires) : undefined,
        dailyBata: c.bata,
      }),
    );
  }

  const routes: (string | null)[] = [];
  for (const { fare: _fare, ...r } of ROUTES) routes.push((void _fare, await make('FleetRoute', r)));

  // Each vehicle's five weeks are worked out first, so it is created with the odometer it ends on.
  for (const [vi, v] of VEHICLES.entries()) {
    const route = v.route === undefined ? null : ROUTES[v.route];
    const running = v.status !== 'Idle';
    const trips: Values[] = [];
    const logs: Values[] = [];
    let km = v.odometer;
    let sinceFill = 0;
    for (let d = -DAYS; d <= -1 && running; d++) {
      // Buses rest about one day in twelve; lorries about two in seven.
      if (rnd(1, route ? 12 : 7) <= (route ? 1 : 2)) continue;
      const loads = route ? route.tripsPerDay : rnd(2, 5);
      const run = route ? route.distanceKm * loads + rnd(4, 18) : rnd(170, 310);
      const acting = route !== null && rnd(1, 15) === 1;
      trips.push({
        tripDate: day(d),
        driver: crew[acting ? 2 : v.driver],
        actingDriver: acting,
        conductor: v.conductor === undefined ? undefined : crew[v.conductor],
        tripType: route ? 'Passenger Service' : 'Delivery',
        route: v.route === undefined ? undefined : routes[v.route],
        fromPlace: route ? route.fromPlace : 'Plant 1, Ranipet',
        toPlace: route ? route.toPlace : SITES[rnd(0, SITES.length - 1)],
        customer: route ? undefined : customers[rnd(0, 1)],
        loads,
        quantity: route ? undefined : loads * (v.capacity ?? 1),
        openingOdometer: km,
        closingOdometer: km + run,
        revenue: route ? Math.round((route.fare * loads * rnd(85, 115)) / 100) : loads * (v.type === 'Transit Mixer' ? 5600 : 7400) + rnd(0, 900),
        notes: acting ? 'Regular driver on leave: acting driver.' : undefined,
      });
      km += run;
      sinceFill += run;
      // Diesel when about a tankful has been run.
      if (sinceFill >= (route && route.distanceKm > 300 ? 900 : 650)) {
        const litres = Math.round((sinceFill / v.kmpl) * 10) / 10;
        const rate = 92 + rnd(0, 180) / 100;
        logs.push({ logType: 'Fuel', logDate: day(d), odometer: km, litres, ratePerLitre: rate, amount: Math.round(litres * rate * 100) / 100, fullTank: true, driver: crew[v.driver], vendor: bunks[vi % 2], billNumber: `B-${rnd(10000, 99999)}`, description: 'Diesel' });
        sinceFill = 0;
      }
      if ((d + DAYS) % 7 === 6) {
        logs.push({ logType: 'Driver Bata', logDate: day(d), amount: CREW[v.driver].bata * 6, driver: crew[v.driver], description: 'Bata for the week' });
        if (route) logs.push({ logType: 'Toll / FASTag', logDate: day(d), amount: rnd(450, 1900), driver: crew[v.driver], description: 'FASTag recharge' });
      }
    }
    if (vi === 1) logs.push({ logType: 'Challan / Fine', logDate: day(-9), amount: 1000, driver: crew[v.driver], description: 'Over-speeding, Krishnagiri' });
    if (vi === 4) logs.push({ logType: 'Tyres', logDate: day(-20), amount: 38500, vendor: workshops[0], billNumber: 'T-4471', description: 'Two rear tyres' });
    if (vi === 2) logs.push({ logType: 'RTO / Permit', logDate: day(-28), amount: 12500, description: 'All India permit fee' });

    const [insurance, fc, permit, tax, puc] = v.docs;
    const vehicle = await make('Vehicle', {
      name: v.reg,
      make: v.make,
      model: v.model,
      modelYear: v.year,
      vehicleType: v.type,
      fuelType: 'Diesel',
      driver: crew[v.driver],
      status: v.status ?? 'Active',
      odometer: km,
      registrationDate: `${v.year}-06-15`,
      rcOwner: orgName,
      chassisNumber: `MAT${448000 + vi * 137}${v.year}`,
      engineNumber: `ENG${91000 + vi * 211}${v.year}`,
      capacity: v.capacity,
      capacityUnit: v.unit ?? (v.seats ? 'Seats' : undefined),
      seats: v.seats,
      gps: vi !== 5,
      route: v.route === undefined ? undefined : routes[v.route],
      tyreCount: v.tyres,
      insuranceExpiry: day(insurance),
      fitnessExpiry: day(fc),
      permitExpiry: day(permit),
      roadTaxExpiry: day(tax),
      pucExpiry: day(puc),
      personalUse: false,
    });
    if (!vehicle) continue;

    await make('VehicleCrew', { vehicle, employee: crew[v.driver], role: 'Driver', fromDate: day(-400), isActive: true });
    if (v.conductor !== undefined) await make('VehicleCrew', { vehicle, employee: crew[v.conductor], role: 'Conductor', fromDate: day(-400), isActive: true });
    if (vi === 2) {
      // The omni bus runs through the night with a second driver and a cleaner.
      await make('VehicleCrew', { vehicle, employee: crew[0], role: 'Driver', fromDate: day(-120), isActive: true });
      await make('VehicleCrew', { vehicle, employee: crew[8], role: 'Cleaner / Helper', fromDate: day(-200), isActive: true });
    }
    for (const t of trips) await fast('FleetTrip', { vehicle, ...t });
    for (const l of logs) await fast('VehicleLog', { vehicle, ...l });

    // Services: the first bus is overdue for engine oil and the second is close to greasing.
    const oilAgo = vi === 0 ? 15400 : 6000 + vi * 900;
    const greaseAgo = vi === 1 ? 4700 : 1500 + vi * 300;
    await make('ServiceSchedule', { vehicle, serviceType: 'Engine Oil', lastDoneDate: day(vi === 0 ? -150 : -60), lastDoneOdometer: km - oilAgo, intervalKm: 15000, intervalDays: 180, workshop: workshops[vi % 2] });
    await make('ServiceSchedule', { vehicle, serviceType: 'Greasing', lastDoneDate: day(-20), lastDoneOdometer: km - greaseAgo, intervalKm: 5000, intervalDays: 45, workshop: workshops[vi % 2] });
    await make('ServiceSchedule', { vehicle, serviceType: 'Brake Service', lastDoneDate: day(-200), lastDoneOdometer: km - 21000, intervalKm: 30000, intervalDays: 365, workshop: workshops[vi % 2] });

    // Tyres on the buses: on the first, one is past its life and one is close.
    if (v.seats) {
      for (const [ti, position] of TYRE_POSITIONS.entries()) {
        const ago = vi === 0 && ti === 0 ? 61000 : vi === 0 && ti === 3 ? 58800 : 14000 + ti * 3500 + vi * 2000;
        await make('VehicleTyre', { vehicle, name: `${['MRF', 'APL', 'JK'][vi % 3]}-${v.reg.slice(-4)}-${ti + 1}`, position, brand: ['MRF Steel Muscle 10.00 R20', 'Apollo EnduRace 295/80 R22.5', 'JK Jetway 10.00 R20'][vi % 3], tyreKind: ti > 3 ? 'Retread' : 'New', fittedOn: day(-Math.round(ago / 330)), fittedOdometer: km - ago, lifeKm: 60000, cost: ti > 3 ? 9500 : 21500 });
      }
    }

    if (vi === 0) await make('FleetContract', { vehicle, contractType: 'Insurance', vendor: insurer, startDate: day(insurance - 365), endDate: day(insurance), recurringCost: 86500, frequency: 'Year', status: 'Running', cardNumber: 'UII/VLR/2025/004512' });
    if (vi === 2) await make('FleetContract', { vehicle, contractType: 'Leasing', startDate: day(-420), endDate: day(675), recurringCost: 185000, frequency: 'Month', activationCost: 500000, status: 'Running', cardNumber: 'LSE-22-0917' });
    if (vi === 3) await make('FleetContract', { vehicle, contractType: 'Fuel Card', vendor: bunks[0], startDate: day(-300), recurringCost: 0, frequency: 'Month', status: 'Running', cardNumber: 'IOC XTRAPOWER 7002 4411' });

    // Workshop: one visit finished and billed, one still in the workshop past its promised date.
    if (vi === 1) {
      const job = await make('WorkshopJob', { vehicle, workshop: workshops[1], driver: crew[v.driver], status: 'Closed', dateIn: day(-12), promisedDate: day(-11), dateOut: day(-10), servicesDone: ['Engine Oil'], odometer: km - 3600, problem: 'Engine oil change, oil and diesel filters, air leak at the rear brake.', labourCharges: 1800, billNumber: 'SDS/2261' });
      if (job) {
        await make('WorkshopJobLine', { workshopJob: job, name: 'Engine oil 15W-40', quantity: 14, rate: 410 });
        await make('WorkshopJobLine', { workshopJob: job, name: 'Oil filter', quantity: 1, rate: 780 });
        await make('WorkshopJobLine', { workshopJob: job, name: 'Brake chamber diaphragm', quantity: 2, rate: 650, remarks: 'Rear axle' });
      }
    }
    if (vi === 6) {
      const job = await make('WorkshopJob', { vehicle, workshop: workshops[0], driver: crew[v.driver], status: 'In Workshop', dateIn: day(-4), promisedDate: day(-1), odometer: km, problem: 'Hydraulic ram leaking; body does not lift fully.', labourCharges: 2500 });
      if (job) {
        await make('WorkshopJobLine', { workshopJob: job, name: 'Hydraulic seal kit', quantity: 1, rate: 4200 });
        await make('WorkshopJobLine', { workshopJob: job, name: 'Hydraulic oil', quantity: 20, rate: 240 });
      }
    }
  }
}
