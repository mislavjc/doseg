"use client"

import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types"
import { usePathname, useRouter } from "next/navigation"
import { useEffect } from "react"

const LINE = 'a[href^="/linije/"]'
const LINE_OR_STOP = `${LINE}, a[href^="/stanice/"]`
/** After the page has settled, so that nothing here competes with it. */
const WARM_UP_MS = 1000
/** A finger that is scrolling has left the link by then. */
const SETTLE_MS = 15

const isElement = (target: EventTarget | null): target is Element =>
  target !== null && "closest" in target

/**
 * Gets line and stop pages ready for a tap: first the code all line pages
 * share, then the page itself while the finger is still on its link. A <Link>
 * alone prefetches only what pages of a kind share, and prefetching every row
 * in full would cost riders more data than the pages they open.
 */
export function PrefetchOnTouch() {
  const router = useRouter()
  const pathname = usePathname()

  useEffect(() => {
    const timer = setTimeout(() => {
      const line = document.querySelector<HTMLAnchorElement>(LINE)
      if (line && !pathname.startsWith("/linije/")) {
        router.prefetch(line.pathname)
      }
      // The first formatter a page makes loads the browser's calendar data,
      // about 40 ms on a phone. Line pages need one before they can paint.
      Intl.DateTimeFormat("hr-HR", { timeZone: "Europe/Zagreb" })
    }, WARM_UP_MS)
    return () => clearTimeout(timer)
  }, [pathname, router])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const cancel = () => clearTimeout(timer)
    const start = ({ target }: PointerEvent) => {
      cancel()
      const link = isElement(target)
        ? target.closest<HTMLAnchorElement>(LINE_OR_STOP)
        : null
      // Buttons in link's clothing pick a stop and open nothing.
      if (link && link.role !== "button") {
        timer = setTimeout(
          () => router.prefetch(link.pathname, { kind: PrefetchKind.FULL }),
          SETTLE_MS
        )
      }
    }
    document.addEventListener("pointerdown", start)
    document.addEventListener("pointercancel", cancel)
    return () => {
      cancel()
      document.removeEventListener("pointerdown", start)
      document.removeEventListener("pointercancel", cancel)
    }
  }, [router])

  return null
}
