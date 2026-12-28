"use client"

import { cn } from "@/lib/utils"

/**
 * Mobile-only segmented toggle shared by the stop list (smjer) and the
 * timetable (where the times are from). Desktop shows both columns instead.
 */
export function SmjerToggle({
  labels,
  active,
  onSelect,
}: {
  labels: Array<string>
  active: number
  onSelect: (i: number) => void
}) {
  return (
    <div className="flex flex-wrap gap-2.5 sm:hidden">
      {labels.map((label, i) => (
        <button
          key={label}
          type="button"
          onClick={() => onSelect(i)}
          aria-pressed={active === i}
          className={cn(
            "min-h-11 border px-3.5 py-1.5 text-left font-mono text-label transition-colors",
            active === i
              ? "border-zg-blue bg-zg-blue text-white"
              : "border-hairline-strong text-ink-muted"
          )}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
