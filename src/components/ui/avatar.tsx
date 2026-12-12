import { cn, initials } from "@/lib/utils";

// Tinted initials derived from the name (ui-guide §12.4).
const TINTS = [
  "bg-[#E6F4F4] text-[#0B6E73]",
  "bg-[#FBF3E6] text-[#8A5A12]",
  "bg-[#ECEFFB] text-[#3B5CCC]",
  "bg-[#E8F5EE] text-[#1F8A4C]",
  "bg-[#FBEDE6] text-[#A3360A]",
  "bg-[#F1ECFA] text-[#5B3FA8]",
];

function tintFor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TINTS[h % TINTS.length];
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
