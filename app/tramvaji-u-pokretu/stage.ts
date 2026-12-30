import { nearestOn } from "./geometry"
import type { Point, TramMap } from "./geometry"
import type { Fonts, Picked } from "./names"
import { hasNumbers, Scene } from "./scene"
import type { Skeleton } from "./skeleton"
import type { TramLight, View } from "./view"

/**
 * The part of the page that moves: camera, gestures and the frame loop. It
 * draws only when something changed on screen: at real pace trams cover less
 * than a pixel a second, so a few frames a second look the same as sixty and
 * leave the phone's battery alone.
 */

export type Hit = { stop: string } | { broj: string } | null

export interface Insets {
  top: number
  left: number
  bottom: number
}

export interface StageOptions {
  /** Takes the gestures and keys. */
  surface: HTMLElement
  fonts: Fonts
  /** Trams under way at a moment of the map's clock. */
  tramsAt: (time: number) => Array<TramLight>
  now: () => number
  pace: () => number
  onHit: (hit: Hit) => void
}

const MAX_K = 40
/** Where a tap on the network seen from afar lands. */
const CLOSE_K = 9
/** Where a stop is shown with its neighbours. */
const STOP_K = 14
/** Pixels around a street that still count as a tap on it. */
const STREET_PX = 24
const TAP_PX = 9
const REACH_PX = 22
const FLIGHT_MS = 380
const NUMBERS_MS = 180
/** Map units a tram covers in a minute, roughly. */
const TRAM_SPEED = 1.7
const CENTRE = { x0: -24.5, x1: 26.5, y0: -9, y1: 45 }

const MIDDLE: Point = { x: 0, y: 0 }

const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches

export class Stage {
  private scene: Scene
  private ground: CanvasRenderingContext2D
  private moving: CanvasRenderingContext2D
  private view: View = { x: 0, y: 0, k: 1 }
  private size = { width: 1, height: 1, ratio: 1 }
  private insets: Insets = { top: 48, left: 0, bottom: 150 }
  private picked: Picked = { line: null, stop: null }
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
  private stale = true
  private home = true
  private stopListening = new AbortController()

  constructor(
    private canvas: HTMLCanvasElement,
    private trams: HTMLCanvasElement,
    private map: TramMap,
    skeleton: Skeleton,
    private options: StageOptions
  ) {
    const [ground, moving, measure] = [
      canvas.getContext("2d", { alpha: false }),
      trams.getContext("2d"),
      document.createElement("canvas").getContext("2d"),
    ]
    if (!ground || !moving || !measure) {
      throw new Error("no 2d canvas")
    }
    this.ground = ground
    this.moving = moving
    this.scene = new Scene(map, skeleton, options.fonts, measure)
    const all = Object.values(map.tracks).flatMap(({ samples }) => samples)
    this.bounds = {
      x0: Math.min(...all.map((p) => p.x)) - 2,
      x1: Math.max(...all.map((p) => p.x)) + 2,
      y0: Math.min(...all.map((p) => p.y)) - 4,
      y1: Math.max(...all.map((p) => p.y)) + 5,
    }
    this.listen()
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
  }

  // --- camera -------------------------------------------------------------

  private fit(b: Stage["bounds"], pad = 14, padY = pad): View {
    const { width, height } = this.size
    const { top, bottom, left } = this.insets
    const room = Math.max(80, height - top - bottom - padY * 2)
    const k = Math.min(
      (width - left - pad * 2) / (b.x1 - b.x0),
      room / (b.y1 - b.y0),
      STOP_K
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
    this.stale = true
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
    const { samples } = this.map.tracks[broj]
    this.home = false
    this.flyTo(
      this.fit(
        {
          x0: Math.min(...samples.map((p) => p.x)),
          x1: Math.max(...samples.map((p) => p.x)),
          y0: Math.min(...samples.map((p) => p.y)),
          y1: Math.max(...samples.map((p) => p.y)),
        },
        24,
        32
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
    this.home = false
    const k = Math.max(STOP_K, this.view.k)
    this.flyTo({
      k,
      x: mark.x - this.insets.left / 2 / k,
      y: mark.y + (this.insets.bottom - this.insets.top) / 2 / k,
    })
  }

  /** Moves only if a panel has covered the stop. */
  reveal(stop: string) {
    const mark = this.map.marks.find((m) => m.stop === stop)
    if (!mark) {
      return
    }
    const { x, y, k } = this.view
    const { width, height } = this.size
    const at = {
      x: (mark.x - x) * k + width / 2,
      y: (mark.y - y) * k + height / 2,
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
    if (hit === "closer") {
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

  private hit(p: Point): Hit | "closer" {
    const { view, picked, scene } = this
    const far = picked.line === null && !hasNumbers(view.k)
    const under = far ? null : scene.tramAt(p, view, 0)
    if (under !== null) {
      return { broj: under }
    }
    const stop = scene.stopAt(p, view, picked, far ? 0 : REACH_PX)
    if (stop !== null) {
      return { stop }
    }
    const tram = far ? null : scene.tramAt(p, view, TAP_PX)
    if (tram !== null) {
      return { broj: tram }
    }
    return far && this.onStreet(p) ? "closer" : null
  }

  private onStreet(p: Point): boolean {
    const reach = STREET_PX / this.view.k
    return Object.values(this.map.tracks).some(({ samples }) =>
      samples.slice(1).some((b, i) => nearestOn(p, samples[i], b).d < reach)
    )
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
    for (const [canvas, c] of [
      [this.canvas, this.ground],
      [this.trams, this.moving],
    ] as const) {
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      c.setTransform(ratio, 0, 0, ratio, 0, 0)
    }
    this.scene.numbers = hasNumbers(this.view.k) ? 1 : 0
    this.stale = true
    this.draw(performance.now())
    this.wake()
  }

  choose(picked: Picked) {
    this.picked = picked
    this.stale = true
    this.wake()
  }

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
    if (
      this.flight ||
      this.drift ||
      this.pointers.size > 0 ||
      this.stale ||
      (this.scene.busy && !reducedMotion())
    ) {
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
      this.stale = true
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
      this.stale = true
    }
    const goal = hasNumbers(this.view.k) ? 1 : 0
    const { numbers } = this.scene
    if (numbers !== goal) {
      const step = reducedMotion() ? 1 : dt / NUMBERS_MS
      this.scene.numbers =
        numbers < goal
          ? Math.min(goal, numbers + step)
          : Math.max(goal, numbers - step)
      this.stale = true
    }
  }

  private draw(time: number) {
    const dt = Math.min(64, Math.max(1, time - this.lastDraw))
    this.lastDraw = time
    this.advance(time, dt)
    const { scene, view, size, picked } = this
    if (this.stale) {
      this.stale = false
      scene.drawGround(this.ground, view, size, picked)
    }
    // While the numbers fade in or out the ground changes on the next frame.
    this.stale = scene.numbers > 0 && scene.numbers < 1
    const trams = this.options.tramsAt(this.options.now())
    scene.drawTrams(
      this.moving,
      view,
      size,
      picked,
      trams,
      time,
      reducedMotion()
    )
  }

  destroy() {
    this.stopListening.abort()
    cancelAnimationFrame(this.frame)
    clearTimeout(this.timer)
  }
}
