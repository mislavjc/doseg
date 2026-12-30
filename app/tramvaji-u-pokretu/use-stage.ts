import { useCallback, useEffect, useRef, useState } from "react"
import type { RefObject } from "react"

import { MapClock } from "./clock"
import type { TramMap } from "./geometry"
import type { Schedule } from "./schedule"
import type { Skeleton } from "./skeleton"
import { Stage } from "./stage"
import type { Hit, Insets, StageOptions } from "./stage"

const MINUTE_MS = 60_000

/** The line someone follows, kept for the next visit. */
const KEPT = "tramvaji-u-pokretu:linija"

function keptLine(map: TramMap): Hit {
  try {
    const broj = localStorage.getItem(KEPT)
    return broj !== null && broj in map.tracks ? { broj } : null
  } catch {
    return null
  }
}

function keepLine(broj: string | null) {
  try {
    if (broj === null) {
      localStorage.removeItem(KEPT)
    } else {
      localStorage.setItem(KEPT, broj)
    }
  } catch {
    // Without storage the page simply opens on the centre.
  }
}

const minuteOf = (time: number) => Math.floor(time / MINUTE_MS) * MINUTE_MS

function fontsOf(element: Element) {
  const style = getComputedStyle(element)
  const family = (name: string) => style.getPropertyValue(name)
  return {
    name: `bold 16px ${family("--font-heros")}`,
    small: `12px ${family("--font-mono")}`,
    smallBold: `bold 12px ${family("--font-mono")}`,
  }
}

/** On a phone the controls cover the foot of the map, on a wide screen its
 *  left side. */
function insetsFor(controls: HTMLElement | null): Insets {
  const { offsetHeight = 170, offsetWidth = 0 } = controls ?? {}
  return offsetWidth > window.innerWidth * 0.6
    ? { top: 56, left: 0, bottom: offsetHeight }
    : { top: 40, left: offsetWidth + 16, bottom: 16 }
}

export interface StageRefs {
  canvas: RefObject<HTMLCanvasElement | null>
  trams: RefObject<HTMLCanvasElement | null>
  /** Lies over both canvases and takes the gestures. */
  surface: RefObject<HTMLDivElement | null>
  controls: RefObject<HTMLDivElement | null>
}

type Wiring = Pick<StageOptions, "tramsAt" | "now" | "pace" | "onHit">

/** Opens the stage once the fonts are in; answers with the way to close it. */
function openStage(
  { canvas, trams, surface, controls }: StageRefs,
  skeleton: Skeleton,
  map: TramMap,
  wiring: Wiring,
  done: (stage: Stage | null) => void
): () => void {
  let gone = false
  let stage: Stage | null = null
  const observer = new ResizeObserver(() => {
    if (trams.current) {
      const { clientWidth, clientHeight } = trams.current
      stage?.resize(clientWidth, clientHeight, insetsFor(controls.current))
    }
  })
  const start = async () => {
    const fonts = fontsOf(document.documentElement)
    await Promise.allSettled(
      Object.values(fonts).map((font) => document.fonts.load(font, "Čž"))
    )
    if (gone || !canvas.current || !trams.current || !surface.current) {
      return
    }
    try {
      stage = new Stage(canvas.current, trams.current, map, skeleton, {
        ...wiring,
        surface: surface.current,
        fonts,
      })
      observer.observe(trams.current)
    } catch {
      stage = null
    }
    done(stage)
  }
  void start()
  return () => {
    gone = true
    observer.disconnect()
    stage?.destroy()
  }
}

/** Owns the canvases for as long as the page is open. The state it returns
 *  changes at most once a minute of the map's clock; frames never render
 *  React. */
export function useStage(
  refs: StageRefs,
  skeleton: Skeleton,
  map: TramMap,
  schedule: Schedule
) {
  const { canvas, trams, surface, controls } = refs
  const stage = useRef<Stage | null>(null)
  const latest = useRef(schedule)
  const [clock] = useState(() => new MapClock())
  const [choice, choose] = useState<Hit>(null)
  const [time, setTime] = useState<number | null>(null)
  const [broken, setBroken] = useState(false)

  const setChoice = useCallback((next: Hit) => {
    choose(next)
    if (!next || "broj" in next) {
      keepLine(next && next.broj)
    }
  }, [])

  useEffect(() => {
    const close = openStage(
      { canvas, trams, surface, controls },
      skeleton,
      map,
      {
        tramsAt: (at) => latest.current.tramsAt(at),
        now: () => {
          const now = clock.now()
          setTime(minuteOf(now))
          return now
        },
        pace: () => clock.pace,
        onHit: setChoice,
      },
      (opened) => {
        stage.current = opened
        setBroken(opened === null)
        setTime(minuteOf(clock.now()))
        choose(keptLine(map))
      }
    )
    return () => {
      close()
      stage.current = null
    }
  }, [canvas, trams, surface, controls, skeleton, map, clock, setChoice])

  useEffect(() => {
    latest.current = schedule
    stage.current?.wake()
  }, [schedule])

  useEffect(() => {
    stage.current?.choose({
      stop: choice && "stop" in choice ? choice.stop : null,
      line: choice && "broj" in choice ? choice.broj : null,
    })
  }, [choice])

  /** Moves the camera once a panel that just opened is on the page, to the
   *  part of the screen it leaves free. */
  const fly = useCallback(
    (move: (to: Stage) => void) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (stage.current) {
            stage.current.leave(insetsFor(controls.current))
            move(stage.current)
          }
        })
      })
    },
    [controls]
  )

  const changeClock = useCallback(
    (change: (clock: MapClock) => void) => {
      change(clock)
      setTime(minuteOf(clock.now()))
      stage.current?.wake()
      return { live: clock.live, pace: clock.pace }
    },
    [clock]
  )

  return {
    choice,
    setChoice,
    time,
    broken,
    fly,
    changeClock,
  }
}
