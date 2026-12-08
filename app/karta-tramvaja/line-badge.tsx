import { cn } from "@/lib/utils"
import { tramLineColor, tramLineToken } from "@/lib/tram-lines"

/** Ink on the light line colours, white on the rest. */
export const badgeInk = (broj: string) =>
  ["tram-yellow", "tram-green"].includes(tramLineToken(broj))
    ? "var(--ink)"
    : "var(--ground)"

/** Square line-number badge in the line's ZET colour. */
export function LineBadge({
  broj,
  className,
}: {
  broj: string
  className?: string
}) {
  return (
    <span
      className={cn(
        "inline-flex h-4 w-[22px] shrink-0 items-center justify-center font-mono text-label",
        className
      )}
      style={{ backgroundColor: tramLineColor(broj), color: badgeInk(broj) }}
    >
      {broj}
    </span>
  )
}

/** "Črnomerec - Savišće": terminals joined with a hyphen, never an en-dash. */
export const lineName = (terminals: [string, string]) =>
  `${terminals[0]} - ${terminals[1]}`
