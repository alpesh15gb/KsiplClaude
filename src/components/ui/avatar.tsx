import { cn, initials } from "@/lib/utils";

// Tinted initials derived from the name.
const TINTS = [
  "bg-primary-soft text-primary",
  "bg-navy-soft text-navy dark:text-fg",
  "bg-info-soft text-info",
  "bg-success-soft text-success",
  "bg-purple-soft text-purple",
  "bg-pink-soft text-pink",
  "bg-teal-soft text-teal",
];

function tintFor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TINTS[h % TINTS.length];
}

/** Overlapping avatars with a "+N" chip, for "who's on leave today" style rows. */
export function AvatarStack({ names, max = 5, size = 30 }: { names: string[]; max?: number; size?: number }) {
  const shown = names.slice(0, max);
  const rest = names.length - shown.length;
  return (
    <div className="flex items-center">
      {shown.map((n, i) => (
        <Avatar key={n + i} name={n} size={size} className={cn("ring-2 ring-surface", i > 0 && "-ml-2")} />
      ))}
      {rest > 0 && (
        <span
          style={{ width: size, height: size }}
          className="-ml-2 inline-flex items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-white ring-2 ring-surface"
        >
          +{rest}
        </span>
      )}
    </div>
  );
}

export function Avatar({ name, src, size = 40, className }: { name: string; src?: string | null; size?: number; className?: string }) {
  const style = { width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)) };
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" style={style} className={cn("shrink-0 rounded-full object-cover", className)} />;
  }
  return (
    <span
      aria-hidden
      style={style}
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-semibold", tintFor(name), className)}
    >
      {initials(name)}
    </span>
  );
}
