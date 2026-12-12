// Self-service profile edits (spec §4.4 "Self" fields): preferred name,
// personal email, current address, blood group, emergency contacts.
import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import type { ProfilePatch } from "@/shared/schemas";

export async function updateOwnProfile(ctx: AppContext, employeeId: string, patch: ProfilePatch) {
  const before = await prisma.employee.findFirstOrThrow({
    where: { id: employeeId, tenantId: ctx.tenant.id },
    select: {
      preferredName: true,
      personalEmail: true,
      currentAddress: true,
      bloodGroup: true,
      emergencyContacts: { select: { name: true, relationship: true, mobile: true }, orderBy: { name: "asc" } },
    },
  });

  const data: Prisma.EmployeeUpdateInput = {};
  const changedBefore: Record<string, unknown> = {};
  const changedAfter: Record<string, unknown> = {};
  const set = <K extends keyof typeof before>(k: K, value: unknown, write: () => void) => {
    if (JSON.stringify(before[k] ?? null) === JSON.stringify(value ?? null)) return;
    changedBefore[k] = before[k] ?? null;
    changedAfter[k] = value ?? null;
    write();
  };

  if (patch.preferredName !== undefined) {
    const v = patch.preferredName?.trim() || null;
    set("preferredName", v, () => (data.preferredName = v));
  }
  if (patch.personalEmail !== undefined) {
    const v = patch.personalEmail?.trim().toLowerCase() || null;
    set("personalEmail", v, () => (data.personalEmail = v));
  }
  if (patch.bloodGroup !== undefined) set("bloodGroup", patch.bloodGroup, () => (data.bloodGroup = patch.bloodGroup ?? null));
  if (patch.currentAddress !== undefined) {
    const a = patch.currentAddress;
    const v = a
      ? { line1: a.line1, line2: a.line2 || null, city: a.city, district: a.district || null, stateCode: a.stateCode, pincode: a.pincode }
      : null;
    set("currentAddress", v, () => (data.currentAddress = v ?? Prisma.DbNull));
  }
  type Contact = { name: string; relationship: string; mobile: string };
  const next: { contacts: Contact[] | null } = { contacts: null };
  if (patch.emergencyContacts !== undefined) {
    const v = patch.emergencyContacts.map((c) => ({ name: c.name, relationship: c.relationship, mobile: c.mobile }));
    set("emergencyContacts", v, () => (next.contacts = v));
  }

  if (Object.keys(changedAfter).length === 0) return { changed: false };

  await prisma.$transaction(async (tx) => {
    if (Object.keys(data).length) await tx.employee.update({ where: { id: employeeId }, data });
    if (next.contacts) {
      await tx.emergencyContact.deleteMany({ where: { employeeId } });
      if (next.contacts.length) await tx.emergencyContact.createMany({ data: next.contacts.map((c) => ({ ...c, employeeId })) });
    }
  });
  await audit(ctx, "employee.profile.self_update", "Employee", employeeId, { before: changedBefore, after: changedAfter });
  return { changed: true };
}
