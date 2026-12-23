// /people/photos: HR adds many profile photos at once. Files are matched to people by the employee code
// (or machine ID) in the file name, shrunk in the browser and uploaded one by one.
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { photoRoster } from "@/lib/services/employee-photos";
import { PageHeader } from "@/components/ui/misc";
import { BulkPhotos } from "@/components/people/bulk-photos";

export const metadata = { title: "Employee photos · HRMS" };

export default async function PeoplePhotosPage() {
  const ctx = await requirePermission("employee.manage");
  const r = await photoRoster(ctx);
  const roster = r.ok ? r.data : [];
  const withPhoto = roster.filter((p) => p.hasPhoto).length;
  return (
    <div>
      <Link href="/people" className="mb-2 inline-flex min-h-9 items-center gap-1 text-sm text-fg-muted hover:text-primary">
        <ChevronLeft className="size-4" /> People
      </Link>
      <PageHeader
        title="Employee photos"
        description={<span className="tnum">{withPhoto.toLocaleString("en-IN")} of {roster.length.toLocaleString("en-IN")} people have a photo</span>}
      />
      <BulkPhotos roster={roster} />
    </div>
  );
}
