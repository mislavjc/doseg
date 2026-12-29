import { metres } from "./geometry"
import type { Layers, LonLat } from "./osm-layers"

interface Node {
  at: LonLat
  next: Array<number>
}
interface Street {
  name: string
  nodes: Map<number, Node>
}

function streetNear(layers: Layers, name: string, start: LonLat): Street {
  const nodes = new Map<number, Node>()
  for (const { kind, name: own, refs, pts } of layers.ways) {
    if (
      kind !== "road" ||
      own !== name ||
      !pts.some((p) => metres(p, start) < 4000)
    ) {
      continue
    }
    for (const [i, ref] of refs.entries()) {
      const node = nodes.get(ref) ?? { at: pts[i], next: [] }
      node.next.push(
        ...refs.slice(Math.max(0, i - 1), i),
        ...refs.slice(i + 1, i + 2)
      )
      nodes.set(ref, node)
    }
  }
  if (nodes.size === 0) {
    throw new Error(`no street "${name}" near the detour`)
  }
  return { name, nodes }
}

function closest({ name, nodes }: Street, p: LonLat): number {
  const [[ref, d]] = [...nodes]
    .map(([id, { at }]) => [id, metres(at, p)] as const)
    .toSorted((a, b) => a[1] - b[1])
  if (d > 40) {
    throw new Error(`"${name}" is ${d.toFixed(0)} m from the regular route`)
  }
  return ref
}

function junctions(street: Street, following: Street): Set<number> {
  const shared = [...street.nodes.keys()].filter((k) => following.nodes.has(k))
  if (shared.length === 0) {
    throw new Error(`"${street.name}" does not meet "${following.name}" in OSM`)
  }
  return new Set(shared)
}

interface Walk {
  d: number
  refs: Array<number>
}

/** The shortest way along one street from a node to the nearest of the goals. */
function along({ name, nodes }: Street, from: number, goals: Set<number>) {
  const done = new Set<number>()
  const open = new Map<number, Walk>([[from, { d: 0, refs: [from] }]])
  while (open.size > 0) {
    const [[ref, walk]] = [...open].toSorted((a, b) => a[1].d - b[1].d)
    if (goals.has(ref)) {
      return walk.refs
    }
    open.delete(ref)
    done.add(ref)
    const here = nodes.get(ref)
    for (const n of here?.next ?? []) {
      const there = nodes.get(n)
      if (here && there && !done.has(n)) {
        const d = walk.d + metres(here.at, there.at)
        if (d < (open.get(n)?.d ?? Infinity)) {
          open.set(n, { d, refs: [...walk.refs, n] })
        }
      }
    }
  }
  throw new Error(`"${name}" is not continuous in OSM`)
}

/**
 * Walk named streets junction to junction, as ZET describes a detour. Throws
 * when two consecutive streets do not meet in OSM, so a path is never guessed.
 */
export function walkStreets(
  layers: Layers,
  names: Array<string>,
  start: LonLat,
  end: LonLat
): Array<LonLat> {
  const streets = names.map((name) => streetNear(layers, name, start))
  let from = closest(streets[0], start)
  const path: Array<LonLat> = []
  for (const [i, street] of streets.entries()) {
    const goals =
      i + 1 < streets.length
        ? junctions(street, streets[i + 1])
        : new Set([closest(street, end)])
    const refs = along(street, from, goals)
    for (const ref of refs.slice(i === 0 ? 0 : 1)) {
      const node = street.nodes.get(ref)
      if (node) {
        path.push(node.at)
      }
    }
    from = refs.at(-1) ?? from
  }
  return path
}
