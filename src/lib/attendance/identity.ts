// Machine ID history (EmployeeBiometricIdentity, attendance-integration Part A 5.11).
// Employee.biometricCode is only a cache of the open row; punches are matched
// through these rows by punch date, so history survives code changes and re-hires.
import "server-only";
import type { Prisma } from "@prisma/client";
import { dateOnly } from "./geo";
import { enqueueRecompute } from "./recompute";

const DAY = 24 * 3600 * 1000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export class IdentityConflict extends Error {}

/** Another employee already holds this Machine ID on or after `from`? Returns their name. */
export async function machineIdClash(tx: Prisma.TransactionClient, tenantId: string, ebioCode: string, from: Date, exceptEmployeeId?: string) {
  const row = await tx.employeeBiometricIdentity.findFirst({
    where: {
      tenantId,
      ebioCode,
      OR: [{ validTo: null }, { validTo: { gte: from } }],
      ...(exceptEmployeeId ? { employeeId: { not: exceptEmployeeId } } : {}),
    },
    select: { validFrom: true, employee: { select: { fullName: true, code: true } } },
  });
  return row ? `${row.employee.fullName} (${row.employee.code})` : null;
}

/**
 * Sets an employee's Machine ID from `effective` (YYYY-MM-DD): closes the open
 * row the day before and opens a new one; null just closes it. Queues a
 * recompute for days since `effective` that have punches under either code.
 */
export async function changeMachineId(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; employeeId: string; newCode: string | null; effective: string },
) {
  const { tenantId, employeeId, newCode } = input;
  const eff = dateOnly(input.effective);
  if (newCode) {
    const clash = await machineIdClash(tx, tenantId, newCode, eff, employeeId);
    if (clash) throw new IdentityConflict(`Machine ID ${newCode} is already used by ${clash}.`);
  }
  const open = await tx.employeeBiometricIdentity.findMany({
    where: { tenantId, employeeId, OR: [{ validTo: null }, { validTo: { gte: eff } }] },
  });
  const oldCodes = open.map((o) => o.ebioCode);
  for (const row of open) {
    if (row.validFrom >= eff) {
      // Never took effect before the new date: replace it instead of leaving an empty range.
      await tx.employeeBiometricIdentity.delete({ where: { id: row.id } });
    } else {
      await tx.employeeBiometricIdentity.update({ where: { id: row.id }, data: { validTo: new Date(eff.getTime() - DAY) } });
    }
  }
  if (newCode) {
    await tx.employeeBiometricIdentity.create({ data: { tenantId, employeeId, ebioCode: newCode, validFrom: eff } });
  }
  const codes = [...new Set([...oldCodes, ...(newCode ? [newCode] : [])])];
  if (codes.length) {
    const punches = await tx.rawPunch.findMany({
      where: { tenantId, ebioCode: { in: codes }, punchLocal: { gte: eff } },
      select: { punchLocal: true },
      distinct: ["punchLocal"],
      take: 2000,
    });
    await enqueueRecompute(tenantId, employeeId, punches.map((p) => ymd(p.punchLocal)), "MACHINE_ID_CHANGED", tx);
  }
  return { closed: oldCodes, opened: newCode };
}

/** Opens the first identity row for a new employee (no recompute: they have no punches yet). */
export async function openFirstIdentity(tx: Prisma.TransactionClient, tenantId: string, employeeId: string, ebioCode: string, validFrom: Date) {
  const clash = await machineIdClash(tx, tenantId, ebioCode, validFrom, employeeId);
  if (clash) throw new IdentityConflict(`Machine ID ${ebioCode} is already used by ${clash}.`);
  await tx.employeeBiometricIdentity.create({ data: { tenantId, employeeId, ebioCode, validFrom } });
}

/**
 * Employees who should punch on the biometric machine (their own setting, or
 * their branch's, is Biometric or Both) but have no Machine ID open on `day`.
 */
export function missingMachineIdWhere(day: Date): Prisma.EmployeeWhereInput {
  const machine = { in: ["BIOMETRIC", "BOTH"] as ("BIOMETRIC" | "BOTH")[] };
  return {
    biometricIdentities: { none: { validFrom: { lte: day }, OR: [{ validTo: null }, { validTo: { gte: day } }] } },
    OR: [
      { attendanceSource: machine },
      { attendanceSource: null, branchId: null },
      { attendanceSource: null, branch: { attendanceSource: machine } },
    ],
  };
}
