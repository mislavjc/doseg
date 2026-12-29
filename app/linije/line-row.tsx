import Link from "next/link"

import { LineBadge } from "@/app/statistika/editorial/blocks"
import type { LineIndexEntry } from "@/lib/generated/LineIndexEntry"

import { suspensionsOf } from "@/lib/suspensions"

import { routeName } from "./copy"
import { UnlessSuspended } from "./unless-suspended"

/**
 * The canonical imenik row for a line (badge · terminals · dotted leader ·
 * headway fact) — used by the homepage directory.
 */

/** Right-column fact for a row: peak headway, or daily departures. */
function rowFact(line: LineIndexEntry): string {
  const peak = line.peakHeadwayMin
  if (peak !== null && peak !== 0 && peak <= 60) {
    return `svakih ${Math.round(peak)} min`
  }
  return `${line.dailyDepartures} pol. dnevno`
}

export function LineRow({ line }: { line: LineIndexEntry }) {
  return (
    <li>
      <Link
        href={`/linije/${line.broj}`}
        className="group flex items-center gap-3.5 border-b border-hairline py-2.5"
      >
        <LineBadge broj={line.broj} />
        <span className="min-w-0 font-heros text-body leading-6 text-ink transition-colors group-hover:text-zg-blue">
          {routeName(line.terminals)}
        </span>
        <span className="h-3 min-w-3 flex-1 border-b border-dotted border-hairline-strong" />
        <span className="max-w-[60%] shrink-0 text-right font-mono text-label text-ink-muted">
          <UnlessSuspended suspensions={suspensionsOf(line.broj)}>
            {rowFact(line)}
          </UnlessSuspended>
        </span>
      </Link>
    </li>
  )
}
