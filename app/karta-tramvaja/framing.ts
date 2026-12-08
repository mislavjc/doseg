import type { TramMapData } from "@/lib/tram-map-data"
import type { View } from "./use-pan-zoom"

/**
 * Desktop opens on the whole network, Prečko to Dubec and the Gračani spur,
 * above the collapsed legend; only the spur (line 15 alone) may reach up
 * beside the header, and its terminus stays on screen. Mobile opens on the city centre, the ring from
 * Trg dr. Franje Tuđmana to Šubićeva and the spur above it with every label
 * whole, framed below the header and zoom buttons and above the collapsed
 * legend. Mobile pins the subject to the top of its frame, so what
 * extends below it gets the spare height.
 */
const CORE = new Set([
  "Trg dr. Franje Tuđmana",
  "Draškovićeva",
  "Šubićeva",
  "Studentski centar",
  "Glavni kolodvor",
])
const MOBILE_MAX = 640
const SPUR = "15"
const ZOOM_W = 60
const PAD = 24
const DESKTOP_TOP = 28
const DESKTOP_BOTTOM = 88
const MOBILE_TOP = 118
const MOBILE_BOTTOM = 150
/** Px the widest mobile view keeps beside the network and above and below it for names. */
const MOBILE_EDGE = 30
const MOBILE_REACH = 28

function frame(width: number, height: number) {
  return width < MOBILE_MAX
    ? { x0: 12, y0: MOBILE_TOP, x1: width - 12, y1: height - MOBILE_BOTTOM }
    : {
        x0: PAD,
        y0: DESKTOP_TOP,
        x1: width - ZOOM_W - PAD,
        y1: height - DESKTOP_BOTTOM,
      }
}

/**
 * What to open on: on mobile the centre ring and the Gračani spur above it,
 * so the spur's labels open below the zoom buttons; on desktop everything. Returns the stations' map-unit box and how far their labels
 * reach past it. Labels are 16px on screen and keep their screen offsets
 * when zoomed out, so on desktop that reach is reserved in pixels. A phone
 * is too narrow for that: mobile keeps the spur's names on the right whole
 * but frames the other sides in map units, as if labels scaled with the
 * map, and lets placement drop what no longer fits.
 */
function subject(data: TramMapData, mobile: boolean) {
  const core = data.stations.filter((s) =>
    mobile ? CORE.has(s.name) || s.lines.includes(SPUR) : true
  )
  const boxes = core.map((s) => [
    s.label.x,
    s.label.y - 12,
    s.label.x + s.label.w,
    s.label.y + 4,
  ])
  const box = {
    x0: Math.min(...core.map((s) => s.x)),
    y0: Math.min(...core.map((s) => s.y)),
    x1: Math.max(...core.map((s) => s.x)),
    y1: Math.max(...core.map((s) => s.y)),
  }
  return {
    box,
    reach: {
      x0: box.x0 - Math.min(...boxes.map((l) => l[0])),
      y0: box.y0 - Math.min(...boxes.map((l) => l[1])),
      x1: Math.max(...boxes.map((l) => l[2])) - box.x1,
      y1: Math.max(...boxes.map((l) => l[3])) - box.y1,
    },
  }
}

/** The expanded desktop legend's height, which the opening view keeps clear. */
const LEGEND_H = 110

/**
 * The opening view for the drawn map: the whole network above the expanded
 * legend on desktop, the centre on mobile (openingView fitted to the frame
 * left over), as a pan/zoom view of the full-height SVG.
 */
export function fitView(data: TramMapData) {
  return (width: number, height: number): View => {
    const fitH = width < MOBILE_MAX ? height : height - LEGEND_H
    const [vx, vy, vw, vh] = data.viewBox
    const k0f = Math.min(width / vw, fitH / vh)
    const v = openingView(data)(width, fitH)
    const k = v.s * k0f
    const ox = v.x + v.s * ((width - vw * k0f) / 2 - vx * k0f)
    const oy = v.y + v.s * ((fitH - vh * k0f) / 2 - vy * k0f)
    const k0 = Math.min(width / vw, height / vh)
    const s = k / k0
    return {
      x: ox + k * vx - s * ((width - vw * k0) / 2),
      y: oy + k * vy - s * ((height - vh * k0) / 2),
      s,
    }
  }
}

/**
 * The widest the map goes. Desktop: the opening view, the whole network
 * above the legend. Mobile: the whole network across the screen, centred
 * between the header and the collapsed legend; at this zoom the levels only
 * name termini and the main hubs, placed inside the network's own width.
 */
export function widestView(data: TramMapData) {
  const xs = data.stations.map((s) => s.x)
  const ys = data.stations.map((s) => s.y)
  const box = {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  }
  return (width: number, height: number): View => {
    if (width >= MOBILE_MAX) {
      return fitView(data)(width, height)
    }
    const [vx, vy, vw, vh] = data.viewBox
    const k0 = Math.min(width / vw, height / vh)
    const f = frame(width, height)
    const k = Math.min(
      (f.x1 - f.x0 - 2 * MOBILE_EDGE) / (box.x1 - box.x0),
      (f.y1 - f.y0 - 2 * MOBILE_REACH) / (box.y1 - box.y0)
    )
    const s = k / k0
    const ox = (f.x0 + f.x1) / 2 - (k * (box.x0 + box.x1)) / 2
    const oy = (f.y0 + f.y1) / 2 - (k * (box.y0 + box.y1)) / 2
    return {
      x: ox - s * ((width - vw * k0) / 2) + k * vx,
      y: oy - s * ((height - vh * k0) / 2) + k * vy,
      s,
    }
  }
}

export function openingView(data: TramMapData) {
  return (width: number, height: number): View => {
    const [vx, vy, vw, vh] = data.viewBox
    const k = Math.min(width / vw, height / vh)
    const frameBox = frame(width, height)
    const mobile = width < MOBILE_MAX
    const { box, reach } = subject(data, mobile)
    const px = mobile ? 0 : 1
    const area = {
      x0: box.x0 - reach.x0 * (1 - px),
      y0: box.y0 - reach.y0 * (1 - px),
      x1: box.x1,
      y1: box.y1 + reach.y1 * (1 - px),
    }
    const inner = {
      x0: frameBox.x0 + Math.max(0, reach.x0) * px,
      y0: frameBox.y0 + Math.max(0, reach.y0) * px,
      x1: frameBox.x1 - Math.max(0, reach.x1),
      y1: frameBox.y1 - Math.max(0, reach.y1) * px,
    }
    const s = Math.min(
      (inner.x1 - inner.x0) / ((area.x1 - area.x0) * k),
      (inner.y1 - inner.y0) / ((area.y1 - area.y0) * k)
    )
    const cx = (width - vw * k) / 2 + ((area.x0 + area.x1) / 2 - vx) * k
    const top = (height - vh * k) / 2 + (area.y0 - vy) * k
    const cy = top + ((area.y1 - area.y0) / 2) * k
    return {
      x: (inner.x0 + inner.x1) / 2 - s * cx,
      y: mobile ? inner.y0 - s * top : (inner.y0 + inner.y1) / 2 - s * cy,
      s,
    }
  }
}
