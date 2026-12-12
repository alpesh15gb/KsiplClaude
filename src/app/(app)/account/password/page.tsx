import { redirect } from "next/navigation";
import { requireContext } from "@/lib/auth/session";
import { ForcedPasswordScreen } from "../_components/forced-password-screen";

export const metadata = { title: "Set your password" };

// While the account has a temporary password the (app) layout already shows
// this screen in place of every page; afterwards this address goes to My account.
export default async function ForcedPasswordPage() {
  const ctx = await requireContext();
  if (!ctx.user.mustChangePassword) redirect("/account");
  return <ForcedPasswordScreen name={ctx.employee?.preferredName ?? ctx.employee?.fullName.split(" ")[0] ?? ctx.user.name} companyName={ctx.tenant.name} />;
}
