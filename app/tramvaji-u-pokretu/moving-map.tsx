"use client"

import Link from "next/link"
import { useEffect, useMemo, useRef, useState } from "react"

import { serviceMoment, shifted } from "./clock"
import type { MapClock, Pace, ServiceMoment } from "./clock"
import { LineStrip, MapHeader } from "./controls"
import type { NamedStop } from "./controls"
import { LineDetails, StopDetails } from "./details"
import { buildTramMap, linesAt } from "./geometry"
import type { TramMap } from "./geometry"
import type { TramLight } from "./view"
import { Schedule, useTimetable } from "./schedule"
import type { Skeleton } from "./skeleton"
import { TimeBar } from "./time-bar"
import { stopPlaces } from "./trips"
import type { Timetable } from "./trips"
import { useStage } from "./use-stage"
import type { StageRefs } from "./use-stage"

function namedStops(map: TramMap, { names }: Skeleton): Array<NamedStop> {
  return [...new Set(map.marks.map(({ stop }) => stop))]
    .map((stop) => ({ stop, name: names[stop] ?? stop }))
    .toSorted((a, b) => a.name.localeCompare(b.name, "hr"))
}

interface Running {
  live: boolean
  pace: Pace
}

function Details({
  choice,
  map,
  skeleton,
  timetable,
  trams,
  moment,
  live,
  onClose,
}: {
  choice: NonNullable<ReturnType<typeof useStage>["choice"]>
  map: TramMap
  skeleton: Skeleton
  timetable: Timetable
  trams: Array<TramLight>
  moment: ServiceMoment
  live: boolean
  onClose: () => void
}) {
  const { names } = skeleton
  if ("stop" in choice) {
    const { stop } = choice
    return (
      <StopDetails
        key={stop}
        stop={stop}
        name={names[stop] ?? stop}
        lines={linesAt(map, stop)}
        timetable={timetable}
        now={moment.now}
        live={live}
        onClose={onClose}
      />
    )
  }
  const { broj } = choice
  return (
    <LineDetails
      broj={broj}
      line={timetable[broj]}
      trams={trams.filter((tram) => tram.broj === broj).length}
      now={moment.now}
      live={live}
      onClose={onClose}
    />
  )
}

function Canvases({
  canvas,
  trams,
  surface,
}: Pick<StageRefs, "canvas" | "trams" | "surface">) {
  return (
    <>
      <canvas ref={canvas} aria-hidden className="absolute inset-0 size-full" />
      <div
        ref={surface}
        role="application"
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the map takes arrow keys, plus and minus
        tabIndex={0}
        aria-label="Shematska karta zagrebačkih tramvaja. Strelice pomiču kartu, plus i minus mijenjaju mjerilo, nula pokazuje cijelu mrežu."
        className="absolute inset-0 cursor-grab touch-none -outline-offset-2 focus-visible:outline-2 focus-visible:outline-zg-blue active:cursor-grabbing"
      >
        <canvas
          ref={trams}
          aria-hidden
          className="pointer-events-none size-full"
        />
      </div>
    </>
  )
}

/** What stands in for the map where nothing can be drawn. */
function NoMap() {
  return (
    <p className="absolute inset-x-4 top-1/3 text-center font-heros text-body text-ink-2">
      Ovaj preglednik ne može nacrtati kartu.{" "}
      <Link href="/linije" className="text-zg-blue">
        Otvori popis linija
      </Link>
    </p>
  )
}

function useMapState(refs: StageRefs, skeleton: Skeleton) {
  const map = useMemo(() => buildTramMap(skeleton), [skeleton])
  const timetable = useTimetable()
  const schedule = useMemo(
    () => new Schedule(stopPlaces(map), timetable),
    [map, timetable]
  )
  const stage = useStage(refs, skeleton, map, schedule)
  const { choice, fly, time } = stage
  const stop = choice && "stop" in choice ? choice.stop : null
  useEffect(() => {
    if (stop !== null) {
      fly((to) => to.reveal(stop))
    }
  }, [fly, stop])
  const broj = choice && "broj" in choice ? choice.broj : null
  useEffect(() => {
    if (broj !== null) {
      fly((to) => to.showLine(broj))
    }
  }, [fly, broj])
  const moment = serviceMoment(time ?? 0)
  const { date } = moment
  const running = useMemo(
    () => (timetable ? schedule.running(date) : null),
    [schedule, timetable, date]
  )
  const at = time ?? 0
  const service = schedule.service(at)
  return { ...stage, map, timetable, moment, running, service, schedule }
}

export function MovingMap({ skeleton }: { skeleton: Skeleton }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const trams = useRef<HTMLCanvasElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const controls = useRef<HTMLDivElement>(null)
  const state = useMapState({ canvas, trams, surface, controls }, skeleton)
  const { choice, setChoice, time, fly, map, moment } = state
  const [{ live, pace }, setRunning] = useState<Running>({
    live: true,
    pace: 1,
  })
  const [far, setFar] = useState(false)
  const stops = useMemo(() => namedStops(map, skeleton), [map, skeleton])
  const change = (how: (clock: MapClock) => void) =>
    setRunning(state.changeClock(how))

  return (
    <>
      <Canvases canvas={canvas} trams={trams} surface={surface} />
      {state.broken && <NoMap />}
      <MapHeader
        stops={stops}
        far={far}
        onPick={(stop) => {
          setChoice({ stop })
          fly((to) => to.showStop(stop))
        }}
        onFar={() => {
          fly((to) => (far ? to.showCentre() : to.showAll()))
          setFar(!far)
        }}
      />
      <div
        ref={controls}
        className="pointer-events-none absolute inset-x-0 bottom-0 *:pointer-events-auto md:right-auto md:bottom-4 md:left-4 md:w-[440px]"
      >
        {state.timetable && choice && (
          <Details
            choice={choice}
            map={map}
            skeleton={skeleton}
            timetable={state.timetable}
            trams={state.schedule.tramsAt(time ?? 0)}
            moment={moment}
            live={live}
            onClose={() => setChoice(null)}
          />
        )}
        <div className="relative bg-ground px-3 pt-2 pb-[max(--spacing(3),env(safe-area-inset-bottom))]">
          <LineStrip
            lines={Object.keys(skeleton.lines)}
            running={state.running}
            chosen={choice && "broj" in choice ? choice.broj : null}
            onChoose={(broj) => setChoice(broj === null ? null : { broj })}
          />
          <TimeBar
            moment={time === null ? null : moment}
            live={live}
            pace={pace}
            service={state.service}
            onMinute={(minute) =>
              change((clock) =>
                clock.set(shifted(time ?? 0, minute - moment.minute))
              )
            }
            onPace={(next) => change((clock) => clock.setPace(next))}
            onLive={() => change((clock) => clock.goLive())}
          />
        </div>
      </div>
    </>
  )
}
