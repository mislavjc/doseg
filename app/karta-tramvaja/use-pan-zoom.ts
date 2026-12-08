"use client"

import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

export type View = { x: number; y: number; s: number }

const MAX_ZOOM = 12

const isElement = (target: EventTarget): target is Element =>
  "closest" in target

/**
 * Zoom toward/away from a point up to MAX_ZOOM; at or past the widest view
 * the map settles on that view, framed, instead of drifting off centre.
 */
function zoomAtPoint(
  v: View,
  factor: number,
  px: number,
  py: number,
  widest: View
): View {
  const ns = Math.min(MAX_ZOOM, v.s * factor)
  if (ns <= widest.s * 1.001) {
    return widest
  }
  return {
    x: px - (px - v.x) * (ns / v.s),
    y: py - (py - v.y) * (ns / v.s),
    s: ns,
  }
}

type Floor = React.RefObject<View>
/**
 * The container's top-left on the page, kept by its ResizeObserver: reading
 * it per event forced a layout every frame.
 */
type Origin = React.RefObject<{ left: number; top: number }>
/**
 * Moves the view. `direct` (touch and drag) writes only the map's CSS
 * transform each frame and re-renders once the gesture ends, so the names
 * and trams scale with the map until the fingers lift; wheel and buttons
 * re-render every frame.
 */
type Update = (next: (v: View) => View, direct?: boolean) => void

/** Gesture events this long apart are one gesture: glide waits it out. */
const SETTLE_MS = 200

export const transformOf = (v: View) =>
  `translate(${v.x}px,${v.y}px) scale(${v.s})`

function useWheelZoom(
  containerRef: React.RefObject<HTMLDivElement | null>,
  setView: Update,
  floor: Floor,
  origin: Origin
) {
  // passive: false required to prevent page scroll
  useEffect(() => {
    const el = containerRef.current
    if (!el) {
      return
    }
    const handler = (e: WheelEvent) => {
      e.preventDefault()
      const rect = origin.current
      setView((v) =>
        zoomAtPoint(
          v,
          e.deltaY > 0 ? 0.92 : 1.08,
          e.clientX - rect.left,
          e.clientY - rect.top,
          floor.current
        )
      )
    }
    el.addEventListener("wheel", handler, { passive: false })
    return () => el.removeEventListener("wheel", handler)
  }, [containerRef, setView, floor, origin])
}

function usePointers(
  containerRef: React.RefObject<HTMLDivElement | null>,
  setView: Update,
  floor: Floor,
  origin: Origin,
  flush: () => void
) {
  const ptrs = useRef(new Map<number, { x: number; y: number }>())
  const pinchDist = useRef<number | null>(null)
  const dragStart = useRef<{ x: number; y: number } | null>(null)

  const onDown = useCallback(
    (e: React.PointerEvent) => {
      const ui = isElement(e.target) ? e.target.closest("[data-ui]") : null
      if (ui && !ui.closest("svg")) {
        return
      }
      ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (ptrs.current.size === 2) {
        const [a, b] = [...ptrs.current.values()]
        pinchDist.current = Math.hypot(a.x - b.x, a.y - b.y)
      }
      if (ui) {
        return
      }
      dragStart.current = { x: e.clientX, y: e.clientY }
      containerRef.current?.setPointerCapture(e.pointerId)
    },
    [containerRef]
  )

  const onMove = useCallback(
    (e: React.PointerEvent) => {
      const prev = ptrs.current.get(e.pointerId)
      if (!prev) {
        return
      }
      ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (ptrs.current.size === 1) {
        setView(
          (v) => ({
            ...v,
            x: v.x + e.clientX - prev.x,
            y: v.y + e.clientY - prev.y,
          }),
          true
        )
        return
      }
      const pts = [...ptrs.current.values()]
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      const rect = origin.current
      if (pinchDist.current !== null) {
        const factor = dist / pinchDist.current
        const cx = (pts[0].x + pts[1].x) / 2 - rect.left
        const cy = (pts[0].y + pts[1].y) / 2 - rect.top
        setView((v) => zoomAtPoint(v, factor, cx, cy, floor.current), true)
      }
      pinchDist.current = dist
    },
    [setView, floor, origin]
  )

  /** Returns true when the gesture was a tap on the background, not a drag. */
  const onUp = useCallback(
    (e: React.PointerEvent) => {
      const was = ptrs.current.delete(e.pointerId)
      if (ptrs.current.size < 2) {
        pinchDist.current = null
      }
      if (was && ptrs.current.size === 0) {
        flush()
      }
      const ds = dragStart.current
      dragStart.current = null
      return ds !== null && Math.hypot(e.clientX - ds.x, e.clientY - ds.y) < 4
    },
    [flush]
  )

  return { onDown, onMove, onUp }
}

/**
 * The view, committed to React at most once a frame however fast the events
 * come; `moving` holds while a gesture runs. A gesture's start and end
 * render as transitions, in slices, so lifting the fingers never blocks a
 * frame on the level swap.
 */
function useView() {
  const [view, setView] = useState<View>({ x: 0, y: 0, s: 1 })
  const latest = useRef(view)
  const frame = useRef(0)
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [moving, setMoving] = useState(false)
  const mapRef = useRef<SVGSVGElement>(null)
  const flush = useCallback(() => {
    clearTimeout(settle.current)
    startTransition(() => {
      setMoving(false)
      setView(latest.current)
    })
  }, [])
  const update = useCallback<Update>(
    (next, direct = false) => {
      latest.current = next(latest.current)
      frame.current ||= requestAnimationFrame(() => {
        frame.current = 0
        const map = mapRef.current
        if (direct && map) {
          map.style.transform = transformOf(latest.current)
        } else {
          setView(latest.current)
        }
      })
      startTransition(() => setMoving(true))
      clearTimeout(settle.current)
      settle.current = setTimeout(flush, SETTLE_MS)
    },
    [flush]
  )
  const jump = useCallback((v: View) => {
    latest.current = v
    setView(v)
  }, [])
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current)
      clearTimeout(settle.current)
    },
    []
  )
  return { view, mapRef, moving, update, flush, jump }
}

/**
 * Pan, pinch and wheel zoom over a CSS-transformed SVG. `start` picks the
 * opening view from the container size, so mobile and desktop can open on
 * different zooms. `size` is the container's, for zoom-dependent drawing.
 */
export function usePanZoom(
  start: (width: number, height: number) => View,
  widest: (width: number, height: number) => View
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const floor = useRef<View>({ x: 0, y: 0, s: 0 })
  const origin = useRef({ left: 0, top: 0 })
  const widestRef = useRef(widest)
  const { view, mapRef, moving, update, flush, jump } = useView()
  const startRef = useRef(start)
  const home = useCallback(() => {
    const el = containerRef.current
    if (el) {
      jump(startRef.current(el.clientWidth, el.clientHeight))
    }
  }, [jump])
  useLayoutEffect(home, [home])
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) {
      return
    }
    const observer = new ResizeObserver(() => {
      floor.current = widestRef.current(el.clientWidth, el.clientHeight)
      const { left, top } = el.getBoundingClientRect()
      origin.current = { left, top }
      setSize({ width: el.clientWidth, height: el.clientHeight })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useWheelZoom(containerRef, update, floor, origin)
  const pointers = usePointers(containerRef, update, floor, origin, flush)
  const zoomBy = useCallback(
    (factor: number) => {
      const el = containerRef.current
      if (el) {
        update((v) =>
          zoomAtPoint(
            v,
            factor,
            el.clientWidth / 2,
            el.clientHeight / 2,
            floor.current
          )
        )
      }
    },
    [update]
  )
  return {
    containerRef,
    mapRef,
    view,
    moving,
    size,
    ...pointers,
    zoomBy,
    home,
  }
}
