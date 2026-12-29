import type { ReactNode } from "react"

const ACTION =
  "flex h-11 flex-1 items-center justify-center border border-hairline-strong px-2 font-mono text-label text-zg-blue transition-colors hover:border-zg-blue disabled:text-ink-muted"

/**
 * The rider's stop above the next departures: a question until they pick one,
 * its name after. Both states are the same height, so a remembered stop moves
 * nothing when it appears. No hooks: see EarlyDepartures.
 */
export function StopQuestion({
  stop,
  searching = false,
  onClear,
  onLocate,
  children,
}: {
  stop: string | null
  searching?: boolean
  onClear?: () => void
  onLocate?: () => void
  /** What the search for the nearest stop found. */
  children?: ReactNode
}) {
  return (
    <div className="border-b border-hairline-strong pt-1.5 pb-3 noscript:hidden">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <p
          aria-live="polite"
          className="font-heros text-head font-bold text-ink"
        >
          {stop ?? "Kad dolazi na tvoju stanicu?"}
        </p>
        {stop !== null && (
          <button
            type="button"
            onClick={onClear}
            className="-mr-3 h-11 shrink-0 px-3 font-mono text-label text-ink-muted transition-colors hover:text-ink"
          >
            ukloni
          </button>
        )}
      </div>
      <div className="flex gap-2.5">
        <a href="#stanice" className={ACTION}>
          {stop === null ? "odaberi s popisa" : "promijeni"}
        </a>
        <button
          type="button"
          data-locate=""
          onClick={onLocate}
          disabled={searching}
          className={ACTION}
        >
          {searching ? "tražim te" : "najbliža stanica"}
        </button>
      </div>
      <div role="status" className="font-heros text-body text-ink-2">
        {children}
      </div>
    </div>
  )
}
