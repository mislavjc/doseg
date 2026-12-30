import { readFile } from "node:fs/promises"
import { join } from "node:path"

import { connection } from "next/server"

import { storedPagesOn } from "@/lib/stored-pages/switch"

/** Replaces a worker that is already installed and removes it. */
const REMOVED = `self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.map((name) => caches.delete(name))))
      .then(() => self.registration.unregister())
  )
})
`

/** A route and not a file in public/: Cloudflare caches .js files, and a rider
 *  must get a corrected worker at once. */
export async function GET() {
  await connection()
  const worker = storedPagesOn()
    ? await readFile(
        join(process.cwd(), "lib", "stored-pages", "worker.js"),
        "utf8"
      )
    : REMOVED
  return new Response(worker, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-store",
    },
  })
}
