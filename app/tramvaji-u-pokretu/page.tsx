import type { Metadata } from "next"

import { MovingMap } from "./moving-map"
import { loadSkeleton } from "./skeleton"

/** A prototype: reachable only by its address, and not for search engines. */
export const metadata: Metadata = {
  title: "Tramvaji u pokretu | Doseg",
  description:
    "Zagrebački tramvaji na shematskoj karti, po ZET-ovom voznom redu.",
  robots: { index: false, follow: false },
}

export default function Page() {
  return (
    <main
      id="main-content"
      className="fixed inset-0 touch-none overflow-hidden overscroll-none bg-ground"
    >
      <MovingMap skeleton={loadSkeleton()} />
    </main>
  )
}
