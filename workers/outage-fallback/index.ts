import { notice } from "./notice"

/** Answers for doseg.hr while the server is off. Every request goes to the
 * server first; a saved copy is used only when it fails or stays silent. */

export interface Saved {
  /** Commit the copies were taken from. */
  commit: string
  /** Headers the server sends with every answer. */
  headers: Record<string, string>
  types: Array<string>
  /** Path to [asset name, index into types, 1 when stored gzipped]. */
  files: Record<string, [string, number, 0 | 1]>
}

export interface Env {
  ASSETS: { fetch: (url: string) => Promise<Response> }
  /** Set only on the workers.dev test Workers: the server to ask. */
  ORIGIN?: string
}

interface Context {
  passThroughOnException: () => void
}

/** How long the server gets to start answering, in ms. */
const PATIENCE = { saved: 3000, other: 10_000 }
/** The same, for a while after it failed: still asked first, on a short leash. */
const PATIENCE_AFTER_FAILURE = { saved: 1000, other: 2500 }
const FAILURE_REMEMBERED = 30_000
const RETRY_AFTER = "600"
/** Answered by the Worker itself, to tell from outside that it is attached. */
const STATUS_PATH = "/__doseg-fallback"

let lastFailure = -Infinity

function isDown(status: number): boolean {
  return (status >= 502 && status <= 504) || (status >= 520 && status <= 530)
}

/** On doseg.hr this is the request itself. */
function forServer(request: Request, origin: string | undefined): Request {
  const { pathname, search } = new URL(request.url)
  return origin ? new Request(origin + pathname + search, request) : request
}

/** The server's own answer, untouched, or null when it is down. */
async function askServer(
  request: Request,
  kind: keyof typeof PATIENCE
): Promise<Response | null> {
  const recent = Date.now() - lastFailure < FAILURE_REMEMBERED
  const silence = new AbortController()
  const timer = setTimeout(
    () => silence.abort(),
    (recent ? PATIENCE_AFTER_FAILURE : PATIENCE)[kind]
  )
  try {
    const answer = await fetch(request, { signal: silence.signal })
    if (!isDown(answer.status)) {
      lastFailure = -Infinity
      return answer
    }
    await answer.body?.cancel()
  } catch {
    // Refused, reset or silent: down.
  } finally {
    clearTimeout(timer)
  }
  lastFailure = Date.now()
  return null
}

/** The saved file for a URL. Resized images fall back to their original. */
function savedPath(saved: Saved, url: URL): string | null {
  const path =
    url.pathname === "/_next/image"
      ? (url.searchParams.get("url") ?? "")
      : url.pathname
  const isMapLink =
    path === "/" &&
    (url.searchParams.has("lat") || url.searchParams.has("dlat"))
  return Object.hasOwn(saved.files, path) && !isMapLink ? path : null
}

function isClientNavigation(request: Request, url: URL): boolean {
  return request.headers.has("rsc") || url.searchParams.has("_rsc")
}

function unavailable(saved: Saved, body: string, type: string): Response {
  return new Response(body, {
    status: 503,
    headers: {
      ...saved.headers,
      "Content-Type": type,
      "Cache-Control": "no-store",
      "Retry-After": RETRY_AFTER,
      "X-Doseg-Fallback": "notice",
    },
  })
}

async function savedCopy(
  request: Request,
  env: Env,
  saved: Saved,
  path: string
): Promise<Response | null> {
  const [name, type, gzipped] = saved.files[path]
  const asset = await env.ASSETS.fetch(`https://assets.local/${name}`)
  if (!asset.ok || !asset.body) {
    return null
  }
  const headers = new Headers({
    ...saved.headers,
    "Content-Type": saved.types[type],
    "Cache-Control": "no-store",
    "X-Doseg-Fallback": "copy",
  })
  const takesGzip = /\bgzip\b/u.test(
    request.headers.get("accept-encoding") ?? ""
  )
  if (!gzipped) {
    return new Response(asset.body, { headers })
  }
  if (!takesGzip) {
    return new Response(
      asset.body.pipeThrough(new DecompressionStream("gzip")),
      { headers }
    )
  }
  headers.set("Content-Encoding", "gzip")
  // encodeBody is Workers-only: the bytes are gzipped already.
  const init: ResponseInit & { encodeBody: "manual" } = {
    headers,
    encodeBody: "manual",
  }
  return new Response(asset.body, init)
}

/** What the server would have redirected: http, and a trailing slash. */
function redirectTarget(url: URL): string | null {
  const target = new URL(url)
  target.protocol = "https:"
  if (target.pathname.length > 1) {
    target.pathname = target.pathname.replace(/\/+$/u, "")
  }
  return target.href === url.href ? null : target.href
}

async function withoutServer(
  request: Request,
  env: Env,
  saved: Saved
): Promise<Response> {
  const url = new URL(request.url)
  if (isClientNavigation(request, url)) {
    // Next.js answers a failed client navigation with a full page load.
    return unavailable(saved, "Server unavailable\n", "text/plain")
  }
  const redirect = redirectTarget(url)
  if (redirect) {
    return new Response(null, {
      status: 307,
      headers: { Location: redirect, "Cache-Control": "no-store" },
    })
  }
  const path = savedPath(saved, url)
  const copy = path === null ? null : await savedCopy(request, env, saved, path)
  if (copy) {
    return copy
  }
  return request.headers.get("accept")?.includes("text/html")
    ? unavailable(
        saved,
        notice(saved, url.pathname),
        "text/html; charset=utf-8"
      )
    : unavailable(saved, "Server unavailable\n", "text/plain")
}

export function createFallback(saved: Saved) {
  return {
    async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
      // Anything thrown below sends the request to the server.
      ctx.passThroughOnException()
      if (request.method !== "GET" && request.method !== "HEAD") {
        return fetch(forServer(request, env.ORIGIN))
      }
      const url = new URL(request.url)
      if (url.pathname === STATUS_PATH) {
        return Response.json(
          { commit: saved.commit, files: Object.keys(saved.files).length },
          {
            headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
          }
        )
      }
      const prerendered =
        savedPath(saved, url) !== null || url.pathname === "/karta"
      const answer = await askServer(
        forServer(request, env.ORIGIN),
        prerendered ? "saved" : "other"
      )
      if (answer) {
        return answer
      }
      const fallback = await withoutServer(request, env, saved)
      return request.method === "HEAD" ? new Response(null, fallback) : fallback
    },
  }
}
