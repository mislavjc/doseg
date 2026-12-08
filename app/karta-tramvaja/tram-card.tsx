"use client"

import { IconCrossSmall } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconCrossSmall"

import { LineBadge } from "./line-badge"
import type { Tram } from "./live"

function delayText(delay: number | null) {
  if (delay === null) {
    return "nema podataka"
  }
  const m = Math.round(Math.abs(delay) / 60)
  if (m === 0) {
    return "na vrijeme"
  }
  return delay < 0 ? `${m} min ranije` : `kasni ${m} min`
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="font-mono text-label text-ink-faint">{label}</span>
      <span className="text-body text-ink">{value}</span>
    </div>
  )
}

/** The tapped tram: line, direction, next stop, schedule, vehicle, age. */
export function TramCard({
  tram,
  now,
  onClose,
}: {
  tram: Tram
  now: number | null
  onClose: () => void
}) {
  const age = now === null ? null : Math.max(0, Math.round(now - tram.ts))
  return (
    <div
      data-ui
      data-chrome
      className="absolute right-3 bottom-[96px] left-3 z-20 border border-hairline-strong bg-ground sm:top-4 sm:right-[76px] sm:bottom-auto sm:left-auto sm:w-80"
    >
      <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-3">
            <LineBadge broj={tram.broj} />
            <span className="text-head font-bold text-ink">
              smjer {tram.towards}
            </span>
          </div>
          <span className="font-mono text-label text-ink-faint">
            tramvaj uživo
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Zatvori"
          className="text-ink-muted hover:text-ink"
        >
          <IconCrossSmall size={16} />
        </button>
      </div>
      <div className="flex flex-col gap-4 border-t border-hairline px-5 py-4">
        <Field label="sljedeće stajalište" value={tram.next} />
        <Field label="vozni red" value={delayText(tram.delay)} />
      </div>
      <div className="flex justify-between border-t border-hairline px-5 py-3 font-mono text-label text-ink-faint">
        <span>vozilo {tram.id}</span>
        {age !== null && <span>prije {age} s</span>}
      </div>
    </div>
  )
}
