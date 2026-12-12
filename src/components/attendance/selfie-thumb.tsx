// Small round selfie beside a phone punch; opens the full photo in a new tab.
import { cn } from "@/lib/utils";

export function SelfieThumb({ url, when, className }: { url: string; when?: string; className?: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer noopener"
      title="Open the selfie taken with this punch"
      className={cn("inline-flex shrink-0 overflow-hidden rounded-full ring-1 ring-border transition hover:ring-2 hover:ring-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none", className)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- private, session-checked photo; next/image would cache it publicly */}
      <img src={url} alt={when ? `Selfie taken with the ${when} punch` : "Selfie taken with this punch"} width={36} height={36} loading="lazy" className="size-9 object-cover" />
    </a>
  );
}
