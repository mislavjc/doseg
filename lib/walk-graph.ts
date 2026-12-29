import { readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * Compact walking graph in CSR (Compressed Sparse Row) format.
 * Loaded from the binary file produced by scripts/build-walk-graph.ts.
 */
export interface WalkingGraph {
  nodeCount: number
  edgeCount: number
  /** Interleaved [lat, lon, lat, lon, ...] for each node */
  coords: Float64Array
  /** CSR offset array: edges for node i are at indices offsets[i]..offsets[i+1] */
  offsets: Uint32Array
  /** Edge targets: toIdx for each edge */
  edgeTargets: Uint32Array
  /** Edge distances in centimeters */
  edgeDistCm: Uint32Array
  /** Spatial grid for nearest-node lookup */
  grid: Map<string, Array<number>>
  gridCellSize: number
}

const WALK_GRAPH_PATH = join(process.cwd(), "data/walk-graph.bin")
const BIKE_GRAPH_PATH = join(process.cwd(), "data/bike-graph.bin")
// ~200m in degrees
const GRID_CELL_SIZE = 0.002

const cached = new Map<string, WalkingGraph>()

function readGraphBuffer(
  path: string,
  label: string,
  buildCommand: string
): Buffer {
  try {
    return readFileSync(path)
  } catch {
    throw new Error(
      `${label} graph not found at ${path}. Run "${buildCommand}" to generate it.`
    )
  }
}

function parseGraphArrays(buf: Buffer) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)

  const nodeCount = view.getUint32(0, true)
  const edgeCount = view.getUint32(4, true)

  const coordsBytes = nodeCount * 2 * 8
  const coords = new Float64Array(nodeCount * 2)
  const coordSrc = new Uint8Array(buf.buffer, buf.byteOffset + 8, coordsBytes)
  new Uint8Array(coords.buffer).set(coordSrc)

  const offsetsStart = 8 + coordsBytes
  const offsetsBytes = (nodeCount + 1) * 4
  const offsets = new Uint32Array(nodeCount + 1)
  new Uint8Array(offsets.buffer).set(
    new Uint8Array(buf.buffer, buf.byteOffset + offsetsStart, offsetsBytes)
  )

  const edgesStart = offsetsStart + offsetsBytes
  const edgeTargets = new Uint32Array(edgeCount)
  const edgeDistCm = new Uint32Array(edgeCount)
  for (let i = 0; i < edgeCount; i++) {
    const off = edgesStart + i * 8
    edgeTargets[i] = view.getUint32(off, true)
    edgeDistCm[i] = view.getUint32(off + 4, true)
  }

  return { nodeCount, edgeCount, coords, offsets, edgeTargets, edgeDistCm }
}

/** Marks the nodes of the largest connected piece of the graph. The rest are
 * courtyards and paths cut off from every street: a point tied to one of them
 * could not be reached from anywhere. */
export function mainPiece(
  offsets: Uint32Array,
  edgeTargets: Uint32Array
): Uint8Array {
  const count = offsets.length - 1
  const piece = new Uint32Array(count)
  let largest = { id: 0, size: 0 }
  for (let start = 0, id = 1; start < count; start++) {
    if (piece[start] !== 0) {
      continue
    }
    const members = [start]
    piece[start] = id
    for (let m = 0; m < members.length; m++) {
      for (let e = offsets[members[m]]; e < offsets[members[m] + 1]; e++) {
        const to = edgeTargets[e]
        if (piece[to] === 0) {
          piece[to] = id
          members.push(to)
        }
      }
    }
    if (members.length > largest.size) {
      largest = { id, size: members.length }
    }
    id++
  }
  return Uint8Array.from(piece, (id) => (id === largest.id ? 1 : 0))
}

/** Only nodes on the main piece are offered as nearest nodes. */
function buildSpatialGrid({
  coords,
  nodeCount,
  offsets,
  edgeTargets,
}: ReturnType<typeof parseGraphArrays>) {
  const connected = mainPiece(offsets, edgeTargets)
  const grid = new Map<string, Array<number>>()
  for (let i = 0; i < nodeCount; i++) {
    if (connected[i] === 0) {
      continue
    }
    const cx = Math.floor(coords[i * 2 + 1] / GRID_CELL_SIZE)
    const cy = Math.floor(coords[i * 2] / GRID_CELL_SIZE)
    const key = `${cx},${cy}`
    let cell = grid.get(key)
    if (!cell) {
      cell = []
      grid.set(key, cell)
    }
    cell.push(i)
  }
  return grid
}

function loadGraph(
  path: string,
  label: string,
  buildCommand: string
): WalkingGraph {
  const existing = cached.get(path)
  if (existing) {
    return existing
  }

  const buf = readGraphBuffer(path, label, buildCommand)
  const arrays = parseGraphArrays(buf)
  const grid = buildSpatialGrid(arrays)

  const graph = { ...arrays, grid, gridCellSize: GRID_CELL_SIZE }

  cached.set(path, graph)
  return graph
}

export function getWalkGraph(): WalkingGraph {
  return loadGraph(WALK_GRAPH_PATH, "Walking", "npm run build:walk-graph")
}

export function getBikeGraph(): WalkingGraph {
  return loadGraph(BIKE_GRAPH_PATH, "Bike", "bun scripts/build-bike-graph.ts")
}
