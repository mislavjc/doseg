import { clsx } from "clsx"

import { hhmm, whenLabel } from "./departures"
import type { Answer, Departure, Now } from "./departures"

function label({ time, depot, end }: Departure): string {
  return `${hhmm(time)}${depot ? "S" : ""}${end === undefined ? "" : "*"}`
}

function sentence(answer: Exclude<Answer, { kind: "next" }>): string {
  return answer.kind === "none"
    ? "nema polazaka"
    : answer.why === "clocks"
      ? "ne znamo, noćas se pomiče sat"
      : "ne znamo, nemamo vozni red"
}

/** One boarding place's next departures in a fixed-height line: the first as a
 *  blue chip with how long it is until then, later ones after it. Null `now` is
 *  the server's placeholder. */
export function NextTimes({
  now,
  answer,
}: {
  now: Now | null
  answer: Answer | null
}) {
  if (answer && answer.kind !== "next") {
    return (
      <p className="min-h-6 font-heros text-body text-ink-muted">
        {sentence(answer)}
      </p>
    )
  }
  const first = answer?.departures.at(0)
  const later = answer?.departures.slice(1) ?? []
  // The later times need no width at 12px, where the row must stay on one line,
  // and five characters at 24px, where they may take a line of their own.
  return (
    <p className="flex min-h-6 flex-wrap items-center gap-x-3 whitespace-nowrap">
      <span
        className={clsx(
          "px-1.5 font-mono text-body font-bold tabular-nums",
          first ? "bg-zg-blue text-white" : "bg-surface text-ink-ghost"
        )}
      >
        {first ? label(first) : "--:--"}
      </span>
      {now && first && (
        <>
          <span className="font-heros text-body text-ink-2">
            {whenLabel(now, first)}
          </span>
          <span className="min-w-[calc(10ch-72px)] flex-1 truncate indent-1 font-mono text-label text-ink-muted tabular-nums">
            {later.map((departure) => label(departure)).join("  ")}
          </span>
        </>
      )}
    </p>
  )
}

/** The last stops the asterisks on an answer's times stand for. */
export function shownEnds(answer: Answer | null): Array<string> {
  return answer?.kind === "next"
    ? answer.departures.flatMap(({ end }) => end ?? [])
    : []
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
