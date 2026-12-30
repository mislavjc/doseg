/**
 * Saves what doseg.hr needs without its server, and bundles the Worker with it.
 *
 *   bun workers/outage-fallback/save.ts <out folder>
 *
 * Writes worker.js, upload.json (the asset manifest) and assets/. Files are
 * named by content, so an unchanged site gives an unchanged folder.
 */
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { gzipSync } from "node:zlib"

import { z } from "zod"

import type { Saved } from "./index"

const SITE = "https://doseg.hr"
const PARALLEL = 8
/** Needs the server for everything it does, so it gets the notice instead. */
const NOT_SAVED = new Set(["/karta"])
const ALSO_SAVED = [
  // Lets phones show the pages they have stored (docs/stored-pages.md).
  "/api/build",
  "/robots.txt",
  "/sitemap.xml",
  "/llms.txt",
  "/doseg-mark.png",
  "/district-map.svg",
  "/api/search-index",
  "/api/line-stops",
]
/** Sent with every answer by the Caddyfile. */
const SITE_HEADERS = [
  "strict-transport-security",
  "x-content-type-options",
  "x-xss-protection",
  "referrer-policy",
  "permissions-policy",
  "content-security-policy",
]

const out = process.argv[2]
if (!out) {
  throw new Error("usage: bun save.ts <out folder>")
}
const assets = join(out, "assets")
await rm(out, { recursive: true, force: true })
await mkdir(assets, { recursive: true })

async function get(path: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- retries
      const response = await fetch(SITE + path, {
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
        headers: { "User-Agent": "doseg-outage-fallback" },
      })
      if (response.status === 200) {
        return response
      }
      throw new Error(`${path} answered ${response.status}`)
    } catch (error) {
      if (attempt === 4) {
        throw error
      }
      // oxlint-disable-next-line no-await-in-loop -- retries
      await sleep(attempt * 1000)
    }
  }
}

const Health = z.object({ commit: z.string() })
const liveCommit = async () =>
  Health.parse(await (await get("/api/health")).json()).commit

const saved: Saved = {
  commit: await liveCommit(),
  headers: {},
  types: [],
  files: {},
}
const upload: Record<string, { hash: string; size: number }> = {}

/** Same-site files a page, script or stylesheet names. Scripts name lazy chunks
 *  without the leading /_next/. */
function filesIn(text: string): Array<string> {
  const built = text.matchAll(
    /static\/(?:chunks|media)\/[\w.~-]+\.(?:js|mjs|css|woff2|png|jpg|svg)/gu
  )
  const inPublic = text.matchAll(
    /["'(, ](\/(?!_next\/|\/)[\w./-]+\.(?:png|jpg|webp|svg|json|txt))(?=[?"'), \\])/gu
  )
  return [
    ...[...built].map(([file]) => `/_next/${file}`),
    ...[...inPublic].map(([, path]) => path),
  ]
}

async function save(path: string): Promise<Array<string>> {
  const response = await get(path)
  const type = response.headers.get("content-type") ?? ""
  const bytes = new Uint8Array(await response.arrayBuffer())
  const isText = /text|javascript|json|xml|svg/u.test(type)
  const text = isText ? new TextDecoder().decode(bytes) : ""
  if (type.startsWith("text/html") && !text.trimEnd().endsWith("</html>")) {
    throw new Error(`${path} is cut short`)
  }
  const stored = isText ? gzipSync(bytes, { level: 9 }) : bytes
  const name = createHash("sha256").update(stored).digest("hex").slice(0, 32)
  await writeFile(join(assets, name), stored)
  upload[`/${name}`] = { hash: name, size: stored.length }
  if (!saved.types.includes(type)) {
    saved.types.push(type)
  }
  saved.files[path] = [name, saved.types.indexOf(type), isText ? 1 : 0]
  if (path === "/") {
    for (const header of SITE_HEADERS) {
      saved.headers[header] = response.headers.get(header) ?? ""
    }
  }
  return /html|javascript|css/u.test(type) ? filesIn(text) : []
}

const sitemap = await (await get("/sitemap.xml")).text()
const pages = [...sitemap.matchAll(/<loc>([^<]+)/gu)].map(
  ([, url]) => new URL(url).pathname
)
const seen = new Set([...pages, ...ALSO_SAVED])
const failed: Array<string> = []
// Pages first, then the files they name, then the files those name.
let round = [...seen].filter((path) => !NOT_SAVED.has(path))
while (round.length > 0) {
  const waiting = round
  const found = new Set<string>()
  // oxlint-disable-next-line no-await-in-loop -- each round comes from the last
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let path = waiting.shift(); path; path = waiting.shift()) {
        try {
          // oxlint-disable-next-line no-await-in-loop -- eight at a time
          for (const file of await save(path)) {
            found.add(file)
          }
        } catch (error) {
          failed.push(String(error))
        }
      }
    })
  )
  round = [...found].filter((file) => !seen.has(file))
  for (const file of round) {
    seen.add(file)
  }
}

if (failed.length > 0) {
  throw new Error(`not saved:\n${failed.join("\n")}`)
}
if ((await liveCommit()) !== saved.commit) {
  throw new Error("the site was deployed while saving: run this again")
}

// Same input, same bytes: the queue finishes in a different order every time.
const files = Object.fromEntries(
  Object.entries(saved.files).toSorted(([a], [b]) => (a < b ? -1 : 1))
)
const entry = join(out, "entry.ts")
await writeFile(
  entry,
  `import { createFallback } from ${JSON.stringify(join(import.meta.dirname, "index.ts"))}
export default createFallback(JSON.parse(${JSON.stringify(JSON.stringify({ ...saved, files }))}))`
)
execFileSync("bun", ["build", entry, "--outfile", join(out, "worker.js")])
await writeFile(join(out, "upload.json"), JSON.stringify(upload))

const size = Object.values(upload).reduce((sum, file) => sum + file.size, 0)
// oxlint-disable-next-line no-console -- the result
console.log(
  JSON.stringify({
    commit: saved.commit,
    pages: pages.length - NOT_SAVED.size,
    lines: pages.filter((p) => p.startsWith("/linije/")).length,
    stops: pages.filter((p) => p.startsWith("/stanice/")).length,
    paths: Object.keys(files).length,
    megabytes: Math.round(size / 1e5) / 10,
  })
)
