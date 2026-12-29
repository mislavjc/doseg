import type { Mark, Point, TramMap } from "./geometry"
import type { Skeleton } from "./skeleton"
import { Labels } from "./labels"
import type { Fonts, TextColours } from "./labels"
import { Renderer } from "./renderer"
import type { TramLight, View } from "./renderer"

/**
 * The part of the page that moves: camera, gestures and the frame loop. It
 * draws only when something changed on screen: at real pace trams cover less
 * than a pixel a second, so a few frames a second look the same as sixty and
 * leave the phone's battery alone.
 */

export interface Chosen {
  lines: ReadonlySet<string> | null
  stop: string | null
}

export type Hit = { stop: string } | { broj: string } | null

export interface Insets {
  top: number
  left: number
  bottom: number
}

export interface StageOptions {
  /** Takes the gestures and keys. */
  surface: HTMLElement
  colours: TextColours
  fonts: Fonts
  /** Trams under way at a moment of the map's clock. */
  tramsAt: (time: number) => Array<TramLight>
  now: () => number
  pace: () => number
  onHit: (hit: Hit) => void
}

const MAX_K = 72
/** Where a tap on a bundle seen from afar lands. */
const CLOSE_K = 24
const TAP_PX = 9
const REACH_PX = 22
const FLIGHT_MS = 650
/** Map units a tram covers in a minute, roughly. */
const TRAM_SPEED = 1.7
const CENTRE = { x0: -24, x1: 27, y0: -11, y1: 45 }

const MIDDLE: Point = { x: 0, y: 0 }

const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const len = dx * dx + dy * dy
  const t =
    len === 0
      ? 0
      : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len))
  return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y)
}

export class Stage {
  private renderer: Renderer
  private labels: Labels
  private view: View = { x: 0, y: 0, k: 1 }
  private size = { width: 1, height: 1, ratio: 1 }
  private insets: Insets = { top: 48, left: 0, bottom: 150 }
  private chosen: Chosen = { lines: null, stop: null }
  private dim = 0
  private bounds: { x0: number; x1: number; y0: number; y1: number }
  private flight: { from: View; to: View; start: number } | null = null
  private drift: { vx: number; vy: number } | null = null
  private pointers = new Map<number, Point>()
  private pressed: { at: Point; time: number; moved: boolean } | null = null
  private lastMove: { time: number; vx: number; vy: number } | null = null
  private lastTap = { time: 0, x: 0, y: 0 }
  private frame = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private lastDraw = 0
  private textStale = true
  private home = true
  private stopListening = new AbortController()

  constructor(
    private canvas: HTMLCanvasElement,
    private text: HTMLCanvasElement,
    private map: TramMap,
    private skeleton: Skeleton,
    private options: StageOptions
  ) {
    const context = text.getContext("2d")
    if (!context) {
      throw new Error("no 2d canvas")
    }
    this.renderer = this.newRenderer()
    this.labels = new Labels(
      map,
      skeleton,
      context,
      options.fonts,
      options.colours
    )
    const all = Object.values(map.ribbons).flatMap(({ samples }) => samples)
    this.bounds = {
      x0: Math.min(...all.map((p) => p.x)) - 3,
      x1: Math.max(...all.map((p) => p.x)) + 3,
      y0: Math.min(...all.map((p) => p.y)) - 3,
      y1: Math.max(...all.map((p) => p.y)) + 3,
    }
    this.listen()
  }

  private newRenderer() {
    return new Renderer(this.canvas, this.map, {
      colours: this.skeleton.colours,
      ink: this.options.colours.ink,
      water: this.skeleton.water,
    })
  }

  private listen() {
    const { signal } = this.stopListening
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      handler: (e: HTMLElementEventMap[K]) => void
    ) => {
      this.options.surface.addEventListener(type, handler, {
        signal,
        passive: false,
      })
    }
    on("pointerdown", (e) => this.down(e))
    on("pointermove", (e) => this.move(e))
    on("pointerup", (e) => this.up(e))
    on("pointercancel", (e) => this.cancel(e))
    on("wheel", (e) => this.wheel(e))
    on("keydown", (e) => this.key(e))
    document.addEventListener("visibilitychange", () => this.wake(), { signal })
    this.canvas.addEventListener(
      "webglcontextlost",
      (e) => e.preventDefault(),
      {
        signal,
      }
    )
    this.canvas.addEventListener(
      "webglcontextrestored",
      () => {
        this.renderer = this.newRenderer()
        this.applySize()
      },
      { signal }
    )
  }

  // --- camera -------------------------------------------------------------

  private fit(b: Stage["bounds"], pad = 14): View {
    const { width, height } = this.size
    const { top, bottom, left } = this.insets
    const room = Math.max(80, height - top - bottom - pad * 2)
    const k = Math.min(
      (width - left - pad * 2) / (b.x1 - b.x0),
      room / (b.y1 - b.y0),
      CLOSE_K
    )
    return {
      k,
      x: (b.x0 + b.x1) / 2 - left / 2 / k,
      y: (b.y0 + b.y1) / 2 + (bottom - top) / 2 / k,
    }
  }

  private get minK() {
    return this.fit(this.bounds).k * 0.92
  }

  private clamp({ x, y, k }: View): View {
    const { x0, x1, y0, y1 } = this.bounds
    return {
      k: Math.min(MAX_K, Math.max(this.minK, k)),
      x: Math.min(x1, Math.max(x0 - this.insets.left / 2 / k, x)),
      y: Math.min(y1 + this.insets.bottom / 2 / k, Math.max(y0, y)),
    }
  }

  private set(view: View) {
    this.view = this.clamp(view)
    this.textStale = true
    this.wake()
  }

  private flyTo(to: View) {
    this.drift = null
    if (reducedMotion()) {
      this.set(to)
      return
    }
    this.flight = {
      from: this.view,
      to: this.clamp(to),
      start: performance.now(),
    }
    this.wake()
  }

  showAll() {
    this.home = false
    this.flyTo(this.fit(this.bounds))
  }

  showCentre() {
    this.home = false
    this.flyTo(this.fit(CENTRE, 0))
  }

  showLine(broj: string) {
    const { samples } = this.map.ribbons[broj]
    this.home = false
    this.flyTo(
      this.fit(
        {
          x0: Math.min(...samples.map((p) => p.x)),
          x1: Math.max(...samples.map((p) => p.x)),
          y0: Math.min(...samples.map((p) => p.y)),
          y1: Math.max(...samples.map((p) => p.y)),
        },
        36
      )
    )
  }

  showStop(stop: string) {
    const mark = this.map.marks.find(
      (m) => m.stop === stop && m.name !== "none"
    )
    if (!mark) {
      return
    }
    const { dots } = mark
    this.home = false
    const k = Math.max(CLOSE_K * 0.8, this.view.k)
    this.flyTo({
      k,
      x: (dots[0].x + dots[dots.length - 1].x) / 2 - this.insets.left / 2 / k,
      y:
        (dots[0].y + dots[dots.length - 1].y) / 2 +
        (this.insets.bottom - this.insets.top) / 2 / k,
    })
  }

  /** Moves only if a panel has covered the stop. */
  reveal(stop: string) {
    const [dot] = this.map.marks.find((m) => m.stop === stop)?.dots ?? []
    const { x, y, k } = this.view
    const { width, height } = this.size
    const at = {
      x: (dot.x - x) * k + width / 2,
      y: (dot.y - y) * k + height / 2,
    }
    const { top, left, bottom } = this.insets
    if (
      at.x < left + 20 ||
      at.x > width - 20 ||
      at.y < top + 40 ||
      at.y > height - bottom - 40
    ) {
      this.showStop(stop)
    }
  }

  zoom(factor: number, at: Point = MIDDLE) {
    const from = this.flight?.to ?? this.view
    this.home = false
    this.flyTo(this.zoomed(from, factor, at))
  }

  /** `at` is in pixels from the middle of the screen and stays in place. */
  private zoomed({ x, y, k }: View, factor: number, at: Point): View {
    const next = Math.min(MAX_K, Math.max(this.minK, k * factor))
    return {
      k: next,
      x: x + at.x / k - at.x / next,
      y: y + at.y / k - at.y / next,
    }
  }

  // --- gestures -----------------------------------------------------------

  private place(e: { offsetX: number; offsetY: number }): Point {
    return {
      x: e.offsetX - this.size.width / 2,
      y: e.offsetY - this.size.height / 2,
    }
  }

  private down(e: PointerEvent) {
    if (e.button !== 0) {
      return
    }
    this.options.surface.setPointerCapture(e.pointerId)
    this.pointers.set(e.pointerId, this.place(e))
    this.flight = null
    this.drift = null
    this.lastMove = null
    this.pressed =
      this.pointers.size === 1
        ? { at: this.place(e), time: e.timeStamp, moved: false }
        : null
    this.wake()
  }

  private move(e: PointerEvent) {
    const before = this.pointers.get(e.pointerId)
    if (!before) {
      return
    }
    const now = this.place(e)
    if (this.pressed && !this.pressed.moved) {
      const { at } = this.pressed
      if (Math.hypot(now.x - at.x, now.y - at.y) < TAP_PX) {
        return
      }
      this.pressed.moved = true
      this.pointers.set(e.pointerId, now)
      return
    }
    this.home = false
    const other = [...this.pointers].find(([id]) => id !== e.pointerId)?.[1]
    this.pointers.set(e.pointerId, now)
    const { x, y, k } = this.view
    if (other) {
      const [was, is] = [before, now].map((p) => ({
        x: (p.x + other.x) / 2,
        y: (p.y + other.y) / 2,
        d: Math.max(20, Math.hypot(p.x - other.x, p.y - other.y)),
      }))
      this.set(
        this.zoomed(
          { x: x - (is.x - was.x) / k, y: y - (is.y - was.y) / k, k },
          is.d / was.d,
          is
        )
      )
      return
    }
    const [dx, dy] = [now.x - before.x, now.y - before.y]
    const dt = Math.max(
      1,
      e.timeStamp - (this.lastMove?.time ?? e.timeStamp - 16)
    )
    const mix = this.lastMove ? 0.6 : 1
    this.lastMove = {
      time: e.timeStamp,
      vx: (this.lastMove?.vx ?? 0) * (1 - mix) + (dx / dt) * mix,
      vy: (this.lastMove?.vy ?? 0) * (1 - mix) + (dy / dt) * mix,
    }
    this.set({ x: x - dx / k, y: y - dy / k, k })
  }

  private cancel(e: PointerEvent) {
    this.pointers.delete(e.pointerId)
    this.pressed = null
  }

  private up(e: PointerEvent) {
    if (!this.pointers.delete(e.pointerId)) {
      return
    }
    const { pressed, lastMove } = this
    this.pressed = null
    if (pressed && !pressed.moved) {
      if (e.timeStamp - pressed.time < 600) {
        this.tap(pressed.at, e.timeStamp)
      }
      return
    }
    if (
      this.pointers.size === 0 &&
      lastMove &&
      e.timeStamp - lastMove.time < 60 &&
      !reducedMotion()
    ) {
      this.drift = { vx: lastMove.vx, vy: lastMove.vy }
      this.wake()
    }
  }

  private tap(at: Point, time: number) {
    const { x, y, k } = this.view
    const again =
      time - this.lastTap.time < 320 &&
      Math.hypot(at.x - this.lastTap.x, at.y - this.lastTap.y) < 30
    this.lastTap = { time: again ? 0 : time, ...at }
    if (again) {
      this.zoom(2, at)
      return
    }
    const p = { x: x + at.x / k, y: y + at.y / k }
    const hit = this.hit(p)
    if (hit === "bundle") {
      this.home = false
      this.flyTo({
        x: p.x,
        y: p.y + this.insets.bottom / 4 / CLOSE_K,
        k: CLOSE_K,
      })
      return
    }
    this.options.onHit(hit)
  }

  private hit(p: Point): Hit | "bundle" {
    const { k } = this.view
    const reach = REACH_PX / k
    const [mark] = this.map.marks
      .filter(({ hub }) => k >= (hub ? 7 : 11))
      .map((m: Mark) => ({
        stop: m.stop,
        d: distanceToSegment(p, m.dots[0], m.dots[m.dots.length - 1]),
      }))
      .filter(({ d }) => d <= Math.max(0.6, reach))
      .toSorted((a, b) => a.d - b.d)
    if (mark !== undefined) {
      return { stop: mark.stop }
    }
    const lines = Object.values(this.map.ribbons)
      .map(({ broj, samples }) => ({
        broj,
        d: Math.min(
          ...samples.slice(1).map((s, i) => distanceToSegment(p, samples[i], s))
        ),
      }))
      .filter(({ d }) => d <= Math.max(0.5, reach * 0.7))
      .toSorted((a, b) => a.d - b.d)
    if (k < 13 && lines.length > 2) {
      return "bundle"
    }
    return lines.length > 0 ? { broj: lines[0].broj } : null
  }

  private wheel(e: WheelEvent) {
    e.preventDefault()
    this.home = false
    this.flight = null
    this.drift = null
    const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : 1)
    const factor = Math.exp(
      -Math.max(-90, Math.min(90, pixels)) * (e.ctrlKey ? 0.012 : 0.0035)
    )
    this.set(this.zoomed(this.view, factor, this.place(e)))
  }

  private key(e: KeyboardEvent) {
    const step = 90 / this.view.k
    const { x, y, k } = this.flight?.to ?? this.view
    const moves = new Map<string, () => void>(
      Object.entries({
        ArrowLeft: () => this.flyTo({ x: x - step, y, k }),
        ArrowRight: () => this.flyTo({ x: x + step, y, k }),
        ArrowUp: () => this.flyTo({ x, y: y - step, k }),
        ArrowDown: () => this.flyTo({ x, y: y + step, k }),
        "+": () => this.zoom(1.5),
        "=": () => this.zoom(1.5),
        "-": () => this.zoom(1 / 1.5),
        "0": () => this.showAll(),
        Escape: () => this.options.onHit(null),
      })
    )
    const act = moves.get(e.key)
    if (e.metaKey || e.ctrlKey || e.altKey || !act) {
      return
    }
    e.preventDefault()
    this.home = false
    act()
  }

  // --- frames -------------------------------------------------------------

  /** The part of the screen that panels leave free. */
  leave(insets: Insets) {
    this.insets = insets
  }

  resize(width: number, height: number, insets: Insets) {
    const first = this.size.width === 1
    this.size = {
      width,
      height,
      ratio: Math.min(3, window.devicePixelRatio || 1),
    }
    this.insets = insets
    if (first || this.home) {
      this.view = this.fit(CENTRE, 0)
    } else {
      this.view = this.clamp(this.view)
    }
    this.applySize()
  }

  private applySize() {
    const { width, height, ratio } = this.size
    this.renderer.resize(width, height, Math.min(2, ratio))
    this.text.width = Math.round(width * ratio)
    this.text.height = Math.round(height * ratio)
    this.textStale = true
    this.draw(performance.now())
    this.wake()
  }

  choose(chosen: Chosen) {
    if (chosen.lines === null) {
      // Keep what was dimmed until it has faded back in.
      this.chosen = {
        ...chosen,
        lines: this.dim > 0 ? this.chosen.lines : null,
      }
      this.releasing = true
    } else {
      this.chosen = chosen
      this.releasing = false
    }
    this.textStale = true
    this.wake()
  }

  private releasing = false

  /** Draw soon: something changed. */
  wake() {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.frame && !document.hidden) {
      this.frame = requestAnimationFrame((time) => {
        this.frame = 0
        this.draw(time)
        this.plan()
      })
    }
  }

  /** Decides when the next frame is worth drawing. */
  private plan() {
    if (this.frame || document.hidden) {
      return
    }
    if (this.flight || this.drift || this.pointers.size > 0 || this.textStale) {
      this.wake()
      return
    }
    const pace = this.options.pace()
    if (pace === 0) {
      return
    }
    const pixelsPerSecond = (TRAM_SPEED / 60) * pace * this.view.k
    const fps = reducedMotion()
      ? 0.5
      : Math.min(60, Math.max(6, pixelsPerSecond * 3))
    if (fps >= 45) {
      this.wake()
      return
    }
    this.timer = setTimeout(() => this.wake(), 1000 / fps)
  }

  private advance(time: number, dt: number) {
    if (this.flight) {
      const { from, to, start } = this.flight
      const t = Math.min(1, Math.max(0, (time - start) / FLIGHT_MS))
      const e = 1 - (1 - t) ** 3
      const k = from.k * (to.k / from.k) ** e
      // Keeps the path straight on screen while the scale changes.
      const w =
        Math.abs(to.k - from.k) < 0.01
          ? e
          : (1 / from.k - 1 / k) / (1 / from.k - 1 / to.k)
      this.view = {
        k,
        x: from.x + (to.x - from.x) * w,
        y: from.y + (to.y - from.y) * w,
      }
      this.textStale = true
      if (t === 1) {
        this.flight = null
      }
    } else if (this.drift) {
      const { vx, vy } = this.drift
      const { x, y, k } = this.view
      this.view = this.clamp({ x: x - (vx * dt) / k, y: y - (vy * dt) / k, k })
      const slow = Math.exp(-dt / 320)
      this.drift =
        Math.hypot(vx, vy) < 0.02 ? null : { vx: vx * slow, vy: vy * slow }
      this.textStale = true
    }
    const goal = this.releasing || !this.chosen.lines ? 0 : 1
    if (this.dim !== goal) {
      const step = reducedMotion() ? 1 : dt / 200
      this.dim +=
        Math.sign(goal - this.dim) * Math.min(step, Math.abs(goal - this.dim))
      this.textStale = true
    } else if (this.releasing) {
      this.releasing = false
      this.chosen = { ...this.chosen, lines: null }
    }
  }

  private draw(time: number) {
    const dt = Math.min(64, Math.max(1, time - this.lastDraw))
    this.lastDraw = time
    this.advance(time, dt)
    const { width, height, ratio } = this.size
    this.renderer.draw(
      {
        view: this.view,
        trams: this.options.tramsAt(this.options.now()),
        selected: this.chosen.lines,
        dim: this.dim,
      },
      width,
      height,
      Math.min(2, ratio)
    )
    if (this.textStale) {
      this.textStale = this.labels.draw(
        this.view,
        this.size,
        this.chosen,
        reducedMotion() ? 1 : dt / 160
      )
    }
  }

  destroy() {
    this.stopListening.abort()
    cancelAnimationFrame(this.frame)
    clearTimeout(this.timer)
  }
}
