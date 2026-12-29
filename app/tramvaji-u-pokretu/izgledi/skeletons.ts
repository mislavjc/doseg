import type { Skeleton } from "../skeleton"

/**
 * The same hand-placed streets, laid out two ways. Stops, their order and
 * the way each line goes never change here; only which lane of a street a line
 * is drawn on, and how it turns.
 */

/** The arms beyond the centre are drawn shorter, so a phone shows the centre
 *  larger. */
const WEST = -34
const EAST = 27
const ARM = 0.74
const tight = (x: number) =>
  x < WEST ? WEST + (x - WEST) * ARM : x > EAST ? EAST + (x - EAST) * ARM : x

type Corridors = Skeleton["corridors"]

const cornerOf = (leg: string | { to: string }) =>
  typeof leg === "string" ? leg : leg.to

function relaid(
  skeleton: Skeleton,
  lanesOf: (name: string, broj: string) => number,
  turn: (name: string, r: number) => number,
  move: Record<string, { x?: number; y?: number; diag?: [number, number] }>,
  shift: Record<string, number> = {}
): Skeleton {
  const flat = (name: string) => skeleton.corridors[name].y !== undefined
  const corridors: Corridors = Object.fromEntries(
    Object.entries(skeleton.corridors).map(([name, corridor]) => [
      name,
      {
        ...corridor,
        ...(corridor.x !== undefined && { x: tight(corridor.x) }),
        ...move[name],
        lanes: Object.fromEntries(
          Object.keys(corridor.lanes).map((broj) => [broj, lanesOf(name, broj)])
        ),
        stops: corridor.stops.map((stop) => ({
          ...stop,
          lanes: undefined,
          at:
            shift[`${name} ${stop.stop}`] ??
            (flat(name) ? tight(stop.at) : stop.at),
        })),
      },
    ])
  )
  // Line 13 ends on Šubićeva, short of the square, not on Maksimirska.
  const square = "Kvaternikov trg"
  for (const stop of corridors.ilica.stops) {
    if (stop.stop === square) {
      stop.lines = stop.lines.filter((broj) => broj !== "13")
    }
  }
  corridors.drziceva.stops.unshift({
    stop: square,
    at: skeleton.lines["13"].end,
    lines: ["13"],
    hub: true,
  })
  const lines = Object.fromEntries(
    Object.entries(skeleton.lines).map(([broj, line]) => [
      broj,
      {
        start: flat(cornerOf(line.path[0])) ? tight(line.start) : line.start,
        end: flat(cornerOf(line.path[line.path.length - 1]))
          ? tight(line.end)
          : line.end,
        path: line.path.map((leg) =>
          typeof leg === "string" ? leg : { to: leg.to, r: turn(leg.to, leg.r) }
        ),
      },
    ])
  )
  return { ...skeleton, corridors, lines }
}

/** A street is one pair of rails, whatever number of lines runs on it. */
export function streets(skeleton: Skeleton, radius = 3.4): Skeleton {
  return relaid(
    skeleton,
    () => 0,
    (to) => (to === "dubrovnik" ? radius * 2 : radius),
    {
      ilica: { y: 0 },
      kolodvor: { y: 29 },
      zvonimirova: { y: 17 },
      vukovarska: { y: 47 },
      precko: { y: 69.5 },
      "savski-most": { y: 69.5 },
      savska: { x: -21 },
      praska: { x: -6 },
      draskoviceva: { x: 6 },
      drziceva: { x: 23 },
      rackoga: { diag: [-3.5, 0] },
      jukiceva: { diag: [-14.5, 29] },
    },
    { "draskoviceva Traumatologija": 14.5, "rackoga Trg hr. velikana": 1.2 }
  )
}

/** Every line on its own thread, with square turns. */
export function threads(skeleton: Skeleton): Skeleton {
  return relaid(
    skeleton,
    (name, broj) => skeleton.corridors[name].lanes[broj],
    () => 0.02,
    {}
  )
}
