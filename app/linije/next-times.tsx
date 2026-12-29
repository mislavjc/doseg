import { clsx } from "clsx"

import { hhmm, whenLabel } from "./departures"
import type { Now, Upcoming } from "./departures"

/** One boarding place's next departures in a fixed-height line: the first as a
 *  blue chip with how long it is until then, later ones after it. Null `now` is
 *  the server's placeholder. */
export function NextTimes({
  now,
  up,
}: {
  now: Now | null
  up: Upcoming | null
}) {
  const label = (t: number) =>
    `${hhmm(t)}${up?.depotTimes?.includes(t) ? "S" : ""}${up?.ends?.[t] ? "*" : ""}`
  if (now && !up) {
    return (
      <p className="min-h-6 font-heros text-body text-ink-muted">
        nema polazaka
      </p>
    )
  }
  // The later times need no width at 12px, where the row must stay on one line,
  // and five characters at 24px, where they may take a line of their own.
  return (
    <p className="flex min-h-6 flex-wrap items-center gap-x-3 whitespace-nowrap">
      <span
        className={clsx(
          "px-1.5 font-mono text-body font-bold tabular-nums",
          up ? "bg-zg-blue text-white" : "bg-surface text-ink-ghost"
        )}
      >
        {up ? label(up.times[0]) : "--:--"}
      </span>
      {now && up && (
        <>
          <span className="font-heros text-body text-ink-2">
            {whenLabel(now, up)}
          </span>
          <span className="min-w-[calc(10ch-72px)] flex-1 truncate indent-1 font-mono text-label text-ink-muted tabular-nums">
            {up.times
              .slice(1)
              .map((t) => label(t))
              .join("  ")}
          </span>
        </>
      )}
    </p>
  )
}

/** What the asterisk on a shown time means, or nothing. */
export function EndsNote({ ends }: { ends: Array<string> }) {
  const names = [...new Set(ends)]
  return names.length > 0 ? (
    <p className="font-mono text-label text-ink-muted">
      * vozi do stanice {names.join(" ili ")}
    </p>
  ) : null
}
