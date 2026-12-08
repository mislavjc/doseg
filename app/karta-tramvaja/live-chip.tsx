import { cn } from "@/lib/utils"
import type { LiveState } from "./live"
import { STALE_S } from "./live"

function since(age: number) {
  return age < 120 ? `prije ${age} s` : `prije ${Math.round(age / 60)} min`
}

/** "uživo · prije 20 s", or why the trams are missing or old. */
export function LiveChip({
  live,
  age,
}: {
  live: LiveState
  age: number | null
}) {
  const stale = age !== null && age > STALE_S
  const text =
    live.status === "loading"
      ? "uživo · učitavanje"
      : live.status === "none" || age === null
        ? "uživo · nema podataka"
        : `${stale ? "zastarjelo" : "uživo"} · ${since(age)}`
  return (
    <div
      data-chrome
      className="absolute top-[78px] left-3 z-10 flex h-7 items-center gap-2 border border-hairline-strong bg-ground px-3 font-mono text-label text-ink-2 sm:left-4"
    >
      <span
        className={cn(
          "size-2 rounded-full",
          live.status === "live" && !stale ? "bg-zg-blue" : "bg-ink-faint"
        )}
      />
      {text}
    </div>
  )
}
