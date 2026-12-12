// Demo data for the assets module (see MODULES.md).
//
// The story:
//  - Seven categories from the spec's sample template (laptop, phone, SIM, vehicle,
//    tools, PPE, surveying instruments).
//  - About 28 assets across Pune HO, Mumbai, the Hinjewadi and Thane sites and the
//    Ahmedabad office. Most are issued: QS staff hold laptops, site supervisors hold
//    phones, SIMs and the site vehicle, site engineers hold tools, PPE and the total station.
//  - Some are in stock, two are in repair, one gas detector was lost at the Thane site
//    and one old laptop is retired.
//  - History: Meera's laptop was Rohit's before; the Leica Disto went from Meera to
//    Arjun; a phone came back from Farhan in fair condition.
//  - Requests: Arjun asked for a phone for site visits (waiting for Deepa, then HR);
//    Rohit's new-joiner laptop request is approved and waiting for HR to issue it;
//    Meera's earlier laptop request was fulfilled.
import type { AssetCondition, AssetStatus, Prisma, PrismaClient } from "@prisma/client";
import type { ModuleSeed, SeedContext } from "./types";

const DAY = 86_400_000;
const dbDate = (d: Date) => new Date(`${d.toISOString().slice(0, 10)}T00:00:00.000Z`);
const daysAgo = (n: number, hourIst = 11) => {
  const d = new Date(Date.now() - n * DAY);
  const key = new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
  return new Date(new Date(`${key}T00:00:00.000Z`).getTime() + (hourIst - 5.5) * 3600_000);
};
const ymd = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const L = (rupees: number) => Math.round(rupees * 100);

const CATEGORIES = [
  { code: "LAP", name: "Laptop / desktop", icon: "laptop", life: 48, desc: "Laptops and desktops with charger.", requestable: true },
  { code: "PHN", name: "Mobile phone", icon: "smartphone", life: 36, desc: "Company phones for site and field staff.", requestable: true },
  { code: "SIM", name: "SIM card", icon: "sim", life: null, desc: "Company SIMs on a postpaid plan.", requestable: true },
  { code: "VEH", name: "Vehicle", icon: "car", life: 96, desc: "Site vehicles. Allotted by the projects head.", requestable: false },
  { code: "TLS", name: "Tools", icon: "wrench", life: 60, desc: "Power tools and measuring tools.", requestable: true },
  { code: "PPE", name: "PPE / safety gear", icon: "hard-hat", life: 24, desc: "Harnesses and gas detectors (tagged). Helmets and shoes are issued from stores.", requestable: true },
  { code: "SRV", name: "Surveying instruments", icon: "ruler", life: 84, desc: "Total stations, auto levels and accessories.", requestable: true },
] as const;

type A = {
  tag: string;
  cat: (typeof CATEGORIES)[number]["code"];
  name: string;
  make?: string;
  model?: string;
  serial?: string;
  bought: Date;
  cost: number;
  warrantyYears?: number;
  branch: string;
  spot?: string;
  condition?: AssetCondition;
  status?: AssetStatus;
  holder?: string;
  issuedDaysAgo?: number;
  expectedReturnInDays?: number;
  note?: string;
  retired?: string;
};

const ASSETS: A[] = [
  { tag: "LAP-0001", cat: "LAP", name: "Dell Latitude 5440", make: "Dell", model: "Latitude 5440", serial: "DL5440-7H2K9P3", bought: ymd(2024, 4, 12), cost: 78500, warrantyYears: 3, branch: "PUN-HO", holder: "arjun", issuedDaysAgo: 610 },
  { tag: "LAP-0002", cat: "LAP", name: "Dell Latitude 5440", make: "Dell", model: "Latitude 5440", serial: "DL5440-9Q4M1Z8", bought: ymd(2024, 4, 12), cost: 78500, warrantyYears: 3, branch: "PUN-HO", holder: "deepa", issuedDaysAgo: 600 },
  { tag: "LAP-0003", cat: "LAP", name: "Lenovo ThinkPad E14 Gen 5", make: "Lenovo", model: "ThinkPad E14 Gen 5", serial: "PF4XK2LM", bought: ymd(2025, 6, 3), cost: 64990, warrantyYears: 3, branch: "PUN-HO", holder: "meera", issuedDaysAgo: 95, condition: "GOOD" },
  { tag: "LAP-0004", cat: "LAP", name: "Apple MacBook Air M3", make: "Apple", model: "MacBook Air 13 (M3)", serial: "C02ZK1M3Q6L4", bought: ymd(2025, 2, 20), cost: 114900, warrantyYears: 1, branch: "PUN-HO", holder: "ravi", issuedDaysAgo: 290 },
  { tag: "LAP-0005", cat: "LAP", name: "HP EliteBook 840 G10", make: "HP", model: "EliteBook 840 G10", serial: "5CG3421XYZ", bought: ymd(2024, 9, 9), cost: 92300, warrantyYears: 3, branch: "PUN-HO", holder: "priya", issuedDaysAgo: 450 },
  { tag: "LAP-0006", cat: "LAP", name: "Dell Vostro 3430", make: "Dell", model: "Vostro 3430", serial: "DV3430-2B7N5", bought: ymd(2025, 1, 15), cost: 52400, warrantyYears: 2, branch: "MUM-BR", holder: "sneha", issuedDaysAgo: 320 },
  { tag: "LAP-0007", cat: "LAP", name: "HP ProBook 450 G10", make: "HP", model: "ProBook 450 G10", serial: "5CD4110ABC", bought: ymd(2026, 11, 18), cost: 61800, warrantyYears: 3, branch: "PUN-HO", spot: "IT cupboard, 4th floor", condition: "NEW" },
  { tag: "LAP-0008", cat: "LAP", name: "Lenovo ThinkPad E14 Gen 4", make: "Lenovo", model: "ThinkPad E14 Gen 4", serial: "PF3ZQ8RT", bought: ymd(2023, 8, 7), cost: 58900, warrantyYears: 3, branch: "PUN-HO", status: "IN_REPAIR", condition: "NOT_WORKING", note: "Keyboard and hinge replacement at the Lenovo service centre, Baner." },
  { tag: "LAP-0009", cat: "LAP", name: "Dell Vostro 3500", make: "Dell", model: "Vostro 3500", serial: "DV3500-1A9X2", bought: ymd(2020, 10, 1), cost: 48200, warrantyYears: 1, branch: "PUN-HO", status: "RETIRED", condition: "NOT_WORKING", retired: "Scrapped: motherboard failure, repair costs more than it is worth." },
  { tag: "LAP-0010", cat: "LAP", name: "Dell Latitude 3440", make: "Dell", model: "Latitude 3440", serial: "DL3440-6T3W8", bought: ymd(2025, 4, 2), cost: 59900, warrantyYears: 3, branch: "AMD-HO", holder: "jignesh", issuedDaysAgo: 240 },

  { tag: "PHN-0001", cat: "PHN", name: "Samsung Galaxy A35", make: "Samsung", model: "Galaxy A35 5G", serial: "IMEI 352938114470215", bought: ymd(2025, 3, 10), cost: 30999, warrantyYears: 1, branch: "SITE-HJW", holder: "mahesh", issuedDaysAgo: 270 },
  { tag: "PHN-0002", cat: "PHN", name: "Samsung Galaxy A35", make: "Samsung", model: "Galaxy A35 5G", serial: "IMEI 352938114470873", bought: ymd(2025, 3, 10), cost: 30999, warrantyYears: 1, branch: "SITE-THN", holder: "imran", issuedDaysAgo: 268 },
  { tag: "PHN-0003", cat: "PHN", name: "Apple iPhone 15", make: "Apple", model: "iPhone 15 128 GB", serial: "IMEI 356789104455821", bought: ymd(2024, 10, 22), cost: 69900, warrantyYears: 1, branch: "PUN-HO", holder: "sunil", issuedDaysAgo: 410 },
  { tag: "PHN-0004", cat: "PHN", name: "Redmi Note 13", make: "Xiaomi", model: "Redmi Note 13 5G", serial: "IMEI 861234056712398", bought: ymd(2024, 7, 5), cost: 17999, warrantyYears: 1, branch: "MUM-BR", spot: "Admin drawer", condition: "FAIR" },

  { tag: "SIM-0001", cat: "SIM", name: "Jio postpaid +91 98220 41187", make: "Jio", model: "Postpaid ₹399", serial: "89918740400012345678", bought: ymd(2025, 3, 10), cost: 0, branch: "SITE-HJW", holder: "mahesh", issuedDaysAgo: 270 },
  { tag: "SIM-0002", cat: "SIM", name: "Airtel postpaid +91 98679 22014", make: "Airtel", model: "Postpaid ₹449", serial: "89910273400098765432", bought: ymd(2025, 3, 10), cost: 0, branch: "SITE-THN", holder: "imran", issuedDaysAgo: 268 },
  { tag: "SIM-0003", cat: "SIM", name: "Jio postpaid +91 98220 55730", make: "Jio", model: "Postpaid ₹399", serial: "89918740400012399001", bought: ymd(2025, 8, 1), cost: 0, branch: "SITE-HJW", holder: "santosh", issuedDaysAgo: 130 },
  { tag: "SIM-0004", cat: "SIM", name: "Vi postpaid +91 99300 18842", make: "Vi", model: "Postpaid ₹401", serial: "89914509000044412077", bought: ymd(2025, 8, 1), cost: 0, branch: "PUN-HO", spot: "HR safe" },

  { tag: "VEH-0001", cat: "VEH", name: "Mahindra Bolero Neo (MH 12 VK 4821)", make: "Mahindra", model: "Bolero Neo N8", serial: "Chassis MA1TA2NE5P2K41873", bought: ymd(2023, 11, 14), cost: 1045000, warrantyYears: 3, branch: "SITE-HJW", holder: "mahesh", issuedDaysAgo: 380, note: "Insurance renews 13 Nov. PUC due every 6 months." },
  { tag: "VEH-0002", cat: "VEH", name: "Tata Ace Gold (MH 04 LQ 9035)", make: "Tata", model: "Ace Gold Petrol", serial: "Chassis MAT445121N3F07722", bought: ymd(2024, 2, 2), cost: 525000, warrantyYears: 2, branch: "SITE-THN", spot: "Site yard, gate 2" },

  { tag: "TLS-0001", cat: "TLS", name: "Bosch hammer drill GBH 2-26", make: "Bosch", model: "GBH 2-26 DRE", serial: "611253770-0042", bought: ymd(2024, 12, 2), cost: 11450, warrantyYears: 1, branch: "SITE-HJW", holder: "santosh", issuedDaysAgo: 120, expectedReturnInDays: 20 },
  { tag: "TLS-0002", cat: "TLS", name: "Leica Disto D2 laser meter", make: "Leica", model: "Disto D2", serial: "1012345678", bought: ymd(2025, 5, 19), cost: 13200, warrantyYears: 2, branch: "PUN-HO", holder: "arjun", issuedDaysAgo: 40 },
  { tag: "TLS-0003", cat: "TLS", name: "Rebar cutter RC-25", make: "Hitachi", model: "VB 16Y", serial: "HK-VB16Y-2211", bought: ymd(2024, 6, 11), cost: 38500, warrantyYears: 1, branch: "SITE-HJW", spot: "Site store, Block A" },

  { tag: "PPE-0001", cat: "PPE", name: "Full-body harness (Karam PN 56)", make: "Karam", model: "PN 56", serial: "KRM56-24-1187", bought: ymd(2025, 9, 1), cost: 4850, branch: "SITE-HJW", holder: "amol", issuedDaysAgo: 90, note: "Inspect every 6 months." },
  { tag: "PPE-0002", cat: "PPE", name: "Gas detector (4-gas)", make: "Honeywell", model: "BW MicroClip XL", serial: "MA223-104455", bought: ymd(2025, 1, 8), cost: 42000, warrantyYears: 2, branch: "SITE-THN", status: "LOST", condition: "GOOD" },
  { tag: "PPE-0003", cat: "PPE", name: "Full-body harness (Karam PN 56)", make: "Karam", model: "PN 56", serial: "KRM56-24-1190", bought: ymd(2025, 9, 1), cost: 4850, branch: "SITE-THN", spot: "Site store", condition: "NEW" },
  { tag: "PPE-0004", cat: "PPE", name: "Full-body harness (Karam PN 56)", make: "Karam", model: "PN 56", serial: "KRM56-24-1191", bought: ymd(2025, 9, 1), cost: 4850, branch: "SITE-THN", holder: "rahul", issuedDaysAgo: 75 },

  { tag: "SRV-0001", cat: "SRV", name: "Leica TS07 total station", make: "Leica", model: "FlexLine TS07 5\"", serial: "TS07-1874452", bought: ymd(2023, 5, 25), cost: 685000, warrantyYears: 2, branch: "SITE-HJW", holder: "santosh", issuedDaysAgo: 200, expectedReturnInDays: 45, note: "Calibration certificate LC/2026/0418, next due May 2027." },
  { tag: "SRV-0002", cat: "SRV", name: "Sokkia B40A auto level", make: "Sokkia", model: "B40A", serial: "SK-B40A-55120", bought: ymd(2024, 1, 30), cost: 32500, warrantyYears: 1, branch: "SITE-THN", status: "IN_REPAIR", condition: "DAMAGED", note: "Compensator check after a fall from the tripod." },
];

async function wipe(prisma: PrismaClient) {
  const apprIds = (await prisma.approvalRequest.findMany({ where: { module: "assets" }, select: { id: true } })).map((a) => a.id);
  if (apprIds.length) {
    await prisma.approvalStep.deleteMany({ where: { requestId: { in: apprIds } } });
    await prisma.approvalRequest.deleteMany({ where: { id: { in: apprIds } } });
  }
  await prisma.assetEvent.deleteMany({});
  await prisma.assetAssignment.deleteMany({});
  await prisma.assetRequest.deleteMany({});
  await prisma.asset.deleteMany({});
  await prisma.assetCategory.deleteMany({});
}

async function seed(ctx: SeedContext) {
  const { prisma, tenantId: T, emp, users, branch } = ctx;
  const hr = users.priya ?? null;

  const cat: Record<string, string> = {};
  let order = 10;
  for (const c of CATEGORIES) {
    const row = await prisma.assetCategory.create({
      data: { tenantId: T, code: c.code, name: c.name, icon: c.icon, description: c.desc, usefulLifeMonths: c.life, requestable: c.requestable, sortOrder: order },
    });
    cat[c.code] = row.id;
    order += 10;
  }

  const ev = (data: Omit<Prisma.AssetEventCreateManyInput, "tenantId">) => ({ tenantId: T, ...data });
  const events: Prisma.AssetEventCreateManyInput[] = [];
  const assetId: Record<string, string> = {};

  for (const a of ASSETS) {
    const status: AssetStatus = a.status ?? (a.holder ? "ISSUED" : "IN_STOCK");
    const holderId = a.holder ? emp[a.holder] : null;
    const addedAt = new Date(a.bought.getTime() + 5 * 3600_000);
    const row = await prisma.asset.create({
      data: {
        tenantId: T, tag: a.tag, categoryId: cat[a.cat], name: a.name, serialNumber: a.serial ?? null, make: a.make ?? null, model: a.model ?? null,
        purchaseDate: a.bought, purchaseCostPaise: a.cost ? L(a.cost) : null,
        warrantyEnd: a.warrantyYears ? new Date(Date.UTC(a.bought.getUTCFullYear() + a.warrantyYears, a.bought.getUTCMonth(), a.bought.getUTCDate() - 1)) : null,
        condition: a.condition ?? "GOOD", status, branchId: branch[a.branch] ?? null, locationNote: a.spot ?? null, notes: a.note ?? null,
        holderEmployeeId: status === "ISSUED" ? holderId : null,
        retiredAt: status === "RETIRED" ? daysAgo(60) : null, retiredReason: a.retired ?? null,
        createdAt: addedAt,
      },
    });
    assetId[a.tag] = row.id;
    events.push(ev({ assetId: row.id, type: "ADDED", at: addedAt, byUserId: hr, details: { condition: "NEW" } }));

    if (status === "ISSUED" && holderId) {
      const at = daysAgo(a.issuedDaysAgo ?? 30, 11);
      const asg = await prisma.assetAssignment.create({
        data: {
          tenantId: T, assetId: row.id, employeeId: holderId, issuedAt: at, issuedByUserId: hr, conditionAtIssue: a.issuedDaysAgo && a.issuedDaysAgo > 365 ? "NEW" : (a.condition ?? "GOOD"),
          expectedReturn: a.expectedReturnInDays ? dbDate(new Date(Date.now() + a.expectedReturnInDays * DAY)) : null,
          issueNote: a.cat === "VEH" ? "Logbook and both keys handed over." : null,
        },
      });
      events.push(ev({ assetId: row.id, type: "ISSUED", at, byUserId: hr, employeeId: holderId, details: { assignmentId: asg.id } }));
    }
    if (status === "IN_REPAIR") events.push(ev({ assetId: row.id, type: "SENT_TO_REPAIR", at: daysAgo(6, 15), byUserId: hr, note: a.note ?? null }));
    if (status === "RETIRED") events.push(ev({ assetId: row.id, type: "RETIRED", at: daysAgo(60, 16), byUserId: hr, note: a.retired ?? null }));
  }

  // ── Earlier holders (history) ──
  const past = async (tag: string, who: string, fromDays: number, toDays: number, back: AssetCondition, note: string | null, by = hr) => {
    const id = assetId[tag];
    const issuedAt = daysAgo(fromDays, 10);
    const returnedAt = daysAgo(toDays, 17);
    const asg = await prisma.assetAssignment.create({
      data: { tenantId: T, assetId: id, employeeId: emp[who], issuedAt, issuedByUserId: by, conditionAtIssue: "NEW", returnedAt, returnedByUserId: by, conditionAtReturn: back, returnNote: note },
    });
    events.push(ev({ assetId: id, type: "ISSUED", at: issuedAt, byUserId: by, employeeId: emp[who], details: { assignmentId: asg.id } }));
    events.push(ev({ assetId: id, type: "RETURNED", at: returnedAt, byUserId: by, employeeId: emp[who], note, details: { assignmentId: asg.id, condition: back } }));
  };
  await past("LAP-0003", "rohit", 150, 97, "GOOD", "Moved to the site; uses the site office desktop now.");
  await past("TLS-0002", "meera", 180, 42, "GOOD", null);
  await past("PHN-0004", "farhan", 420, 35, "FAIR", "Small crack on the back cover.");
  await past("LAP-0008", "vikas", 700, 8, "NOT_WORKING", "Keys not responding, hinge loose.");
  await past("LAP-0009", "meera", 1150, 100, "NOT_WORKING", "Stopped booting. Replaced with LAP-0003.");

  // Gas detector lost at the Thane site while with Nitin.
  {
    const id = assetId["PPE-0002"];
    const issuedAt = daysAgo(160, 9);
    const lostAt = daysAgo(18, 18);
    await prisma.assetAssignment.create({
      data: { tenantId: T, assetId: id, employeeId: emp.nitin, issuedAt, issuedByUserId: hr, conditionAtIssue: "GOOD", returnedAt: lostAt, returnedByUserId: hr, returnNote: "Reported lost: left at the slab level 9 after a pour, not found next morning." },
    });
    events.push(ev({ assetId: id, type: "ISSUED", at: issuedAt, byUserId: hr, employeeId: emp.nitin }));
    events.push(ev({ assetId: id, type: "MARKED_LOST", at: lostAt, byUserId: hr, employeeId: emp.nitin, note: "Left at the slab level 9 after a pour, not found next morning." }));
  }
  await prisma.assetEvent.createMany({ data: events });

  // ── Requests ──
  const hrEmps = [emp.priya, emp.neha].filter(Boolean);

  // Arjun: phone for site visits, waiting for Deepa (then HR).
  {
    const created = daysAgo(1, 10);
    const req = await prisma.assetRequest.create({
      data: { tenantId: T, employeeId: emp.arjun, categoryId: cat.PHN, reasonKind: "PROJECT_NEED", reason: "Site visits to Hinjewadi for the RA bill measurement; I need a phone for photos and calls on site.", neededBy: dbDate(new Date(Date.now() + 10 * DAY)), createdAt: created },
    });
    const appr = await prisma.approvalRequest.create({
      data: {
        tenantId: T, module: "assets", requestType: "ASSET_REQUEST", entityType: "AssetRequest", entityId: req.id, requesterEmployeeId: emp.arjun, createdAt: created,
        chainSnapshot: { steps: [{ order: 1, employeeId: emp.deepa, as: "MANAGER" }, ...hrEmps.map((id) => ({ order: 2, employeeId: id, as: "HR_ADMIN" }))] },
        summary: { title: "Mobile phone request", when: "Needed in 10 days", where: "Holds none in this category · 1 in stock", reason: "Project need: Site visits to Hinjewadi for the RA bill measurement; I need a phone for photos and calls on site.", categoryId: cat.PHN },
      },
    });
    await prisma.approvalStep.createMany({
      data: [{ tenantId: T, requestId: appr.id, order: 1, approverEmployeeId: emp.deepa }, ...hrEmps.map((id) => ({ tenantId: T, requestId: appr.id, order: 2, approverEmployeeId: id }))],
    });
    await prisma.assetRequest.update({ where: { id: req.id }, data: { approvalRequestId: appr.id } });
  }

  // Rohit: new-joiner laptop, approved by Deepa and Priya, waiting for HR to issue.
  {
    const created = daysAgo(4, 12);
    const req = await prisma.assetRequest.create({
      data: { tenantId: T, employeeId: emp.rohit, categoryId: cat.LAP, reasonKind: "NEW_JOINER", reason: "Joined the Hinjewadi QS team; need a laptop for BOQ and billing work.", status: "APPROVED", decidedAt: daysAgo(2, 15), createdAt: created },
    });
    const appr = await prisma.approvalRequest.create({
      data: {
        tenantId: T, module: "assets", requestType: "ASSET_REQUEST", entityType: "AssetRequest", entityId: req.id, requesterEmployeeId: emp.rohit, createdAt: created,
        status: "APPROVED", decidedAt: daysAgo(2, 15), currentStepOrder: 2,
        chainSnapshot: { steps: [{ order: 1, employeeId: emp.deepa, as: "MANAGER" }, ...hrEmps.map((id) => ({ order: 2, employeeId: id, as: "HR_ADMIN" }))] },
        summary: { title: "Laptop / desktop request", when: "No date given", where: "Holds none in this category · 1 in stock", reason: "New joiner: Joined the Hinjewadi QS team; need a laptop for BOQ and billing work.", categoryId: cat.LAP },
      },
    });
    await prisma.approvalStep.createMany({
      data: [
        { tenantId: T, requestId: appr.id, order: 1, approverEmployeeId: emp.deepa, status: "APPROVED", actedByUserId: users.deepa ?? null, decidedAt: daysAgo(3, 11) },
        ...hrEmps.map((id) => ({
          tenantId: T, requestId: appr.id, order: 2, approverEmployeeId: id,
          status: id === emp.priya ? ("APPROVED" as const) : ("SKIPPED" as const), actedByUserId: id === emp.priya ? hr : null, decidedAt: daysAgo(2, 15),
          comment: id === emp.priya ? "LAP-0007 just arrived, will issue this week." : null,
        })),
      ],
    });
    await prisma.assetRequest.update({ where: { id: req.id }, data: { approvalRequestId: appr.id } });
  }

  // Meera: earlier laptop request, fulfilled with LAP-0003.
  {
    const created = daysAgo(99, 10);
    const req = await prisma.assetRequest.create({
      data: {
        tenantId: T, employeeId: emp.meera, categoryId: cat.LAP, reasonKind: "REPLACEMENT", reason: "My old laptop (LAP-0009) stopped booting.", status: "FULFILLED",
        decidedAt: daysAgo(97, 12), fulfilledAssetId: assetId["LAP-0003"], fulfilledAt: daysAgo(95, 11), fulfilledByUserId: hr, createdAt: created,
      },
    });
    const appr = await prisma.approvalRequest.create({
      data: {
        tenantId: T, module: "assets", requestType: "ASSET_REQUEST", entityType: "AssetRequest", entityId: req.id, requesterEmployeeId: emp.meera, createdAt: created,
        status: "APPROVED", decidedAt: daysAgo(97, 12), currentStepOrder: 2,
        summary: { title: "Laptop / desktop request", when: "No date given", where: "Holds 1 in this category · 0 in stock", reason: "Replacement: My old laptop (LAP-0009) stopped booting." },
      },
    });
    await prisma.approvalStep.createMany({
      data: [
        { tenantId: T, requestId: appr.id, order: 1, approverEmployeeId: emp.deepa, status: "APPROVED", actedByUserId: users.deepa ?? null, decidedAt: daysAgo(98, 16) },
        { tenantId: T, requestId: appr.id, order: 2, approverEmployeeId: emp.priya, status: "APPROVED", actedByUserId: hr, decidedAt: daysAgo(97, 12) },
      ],
    });
    await prisma.assetRequest.update({ where: { id: req.id }, data: { approvalRequestId: appr.id } });
    await prisma.assetAssignment.updateMany({ where: { tenantId: T, assetId: assetId["LAP-0003"], employeeId: emp.meera }, data: { requestId: req.id } });
  }
}

export const assetsSeed: ModuleSeed = {
  key: "assets",
  wipe,
  seed,
};
