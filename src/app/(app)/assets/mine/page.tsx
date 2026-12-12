import { requireRoute } from "@/lib/auth/session";
import { MyAssetsView } from "../_my-assets";

export const metadata = { title: "My assets" };

export default async function MyAssetsPage() {
  const ctx = await requireRoute("/assets/mine");
  return <MyAssetsView ctx={ctx} active="/assets/mine" />;
}
