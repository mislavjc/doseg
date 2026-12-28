import { everyMinute } from "../every-minute"
import { NextDepartures } from "../next-departures"
import type { LineSchedule } from "../service-day"
import { chosenStop } from "../stop-choice"
import { StopQuestion } from "../stop-question"
import { stopBoard } from "../stop-times"
import type { LineCalls } from "../stop-times"
import { toHtml } from "./jsx-runtime"

export interface EarlyData {
  broj: string
  line: LineCalls
  schedule: LineSchedule
  terminals: Array<string>
}

/**
 * Entry of the inline script on line pages, bundled into script.generated.ts
 * by scripts/build-early-departures.ts with JSX that renders to a string.
 * Fills the element before the script, and keeps it current until React
 * removes it, however long that takes.
 */
export function show({ broj, line, schedule, terminals }: EarlyData) {
  const target = document.currentScript?.previousElementSibling
  if (!target) {
    return
  }
  const stop = chosenStop(broj, line)
  const board = stop === null ? null : stopBoard(line, stop)
  const update = () => {
    if (!target.isConnected) {
      end()
      return
    }
    target.innerHTML = toHtml(
      <NextDepartures
        schedule={schedule}
        terminals={terminals}
        line={line}
        board={board}
        clock={new Date()}
        picker={<StopQuestion stop={stop} />}
      />
    )
  }
  const end = everyMinute(update)
  update()
}
