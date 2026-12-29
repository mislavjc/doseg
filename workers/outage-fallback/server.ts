/** Asking the server, and what one Cloudflare location knows about it. */

/** How long the server gets to start answering, in ms. */
const PATIENCE = { saved: 3000, other: 10_000 }
/** Silence that starts the two follow-up checks. */
const SUSPICIOUS = 1000
const CHECK_PATIENCE = 2000
const CHECK_GAP = 1000
/** Any prerendered page: Cloudflare does not cache those. */
const CHECK_PATH = "/linije"
/** How long a location without visitors remembers, in seconds. */
const REMEMBERED = 900
/** A location that is known to be down is written again this often, in ms. */
const RENEW = 60_000
/** A lookup slower than this counts as "not known"; the next one follows. */
const LOOKUP_PATIENCE = 250
const STATE_PATH = "/__doseg-fallback/down"

export type Patience = keyof typeof PATIENCE
type Answer = Response | null

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

function failed(status: number): boolean {
  return (status >= 502 && status <= 504) || (status >= 520 && status <= 530)
}

/** The server's own answer, untouched, or null when it fails or stays silent. */
async function ask(request: Request, patience: number): Promise<Answer> {
  const silence = new AbortController()
  const timer = setTimeout(() => silence.abort(), patience)
  try {
    const answer = await fetch(request, { signal: silence.signal })
    if (!failed(answer.status)) {
      return answer
    }
    await answer.body?.cancel()
  } catch {
    // Refused, reset or silent.
  } finally {
    clearTimeout(timer)
  }
  return null
}

/** A file from Cloudflare's own cache says nothing about the server. */
function provesUp(answer: Answer): boolean {
  const cached = answer?.headers.get("cf-cache-status") ?? ""
  return (
    answer !== null &&
    answer.status < 500 &&
    !["HIT", "STALE", "UPDATING"].includes(cached)
  )
}

const openState = () => caches.open("doseg-fallback")

async function lookUp(site: string): Promise<boolean> {
  try {
    const state = await openState()
    return (await state.match(site + STATE_PATH)) !== undefined
  } catch {
    return false
  }
}

export function knownDown(site: string): Promise<boolean> {
  return Promise.race([lookUp(site), sleep(LOOKUP_PATIENCE).then(() => false)])
}

let written = -Infinity

async function remember(site: string, isDown: boolean): Promise<void> {
  const state = await openState()
  written = Date.now()
  await (isDown
    ? state.put(
        site + STATE_PATH,
        new Response("down", {
          headers: { "Cache-Control": `max-age=${REMEMBERED}` },
        })
      )
    : state.delete(site + STATE_PATH))
}

async function checkFails(server: string): Promise<boolean> {
  const check = new Request(server + CHECK_PATH, {
    method: "HEAD",
    redirect: "manual",
  })
  return !provesUp(await ask(check, CHECK_PATIENCE))
}

/** Updates the location's state from one request. Up: one good answer. Down: the
 * request fails or stays silent, and so do two separate checks a second apart. */
async function learn(
  asked: Promise<Answer>,
  wasDown: Promise<boolean>,
  site: string,
  server: string
): Promise<void> {
  let answered = false
  const answer = asked.then((own) => {
    answered = own !== null
    return own
  })
  const early = await Promise.race([answer, sleep(SUSPICIOUS).then(() => null)])
  if (await wasDown) {
    const own = early ?? (await answer)
    if (own === null ? Date.now() - written > RENEW : provesUp(own)) {
      await remember(site, own === null)
    }
    return
  }
  if (early) {
    return
  }
  const checks = await Promise.all([
    checkFails(server),
    sleep(CHECK_GAP).then(() => checkFails(server)),
  ])
  if (!answered && checks.every(Boolean)) {
    await remember(site, true)
  }
}

/** Null as soon as this location knows the server is down. */
async function untilKnownDown(
  asked: Promise<Answer>,
  wasDown: Promise<boolean>,
  site: string
): Promise<Answer> {
  let isDown = await wasDown
  while (!isDown) {
    // oxlint-disable-next-line no-await-in-loop -- polling
    const settled = await Promise.race([
      asked.then(() => true),
      sleep(500).then(() => false),
    ])
    if (settled) {
      return asked
    }
    // oxlint-disable-next-line no-await-in-loop -- polling
    isDown = await knownDown(site)
  }
  return null
}

/** Asks the server and looks up what this location knows at the same moment, so
 * a healthy server's answer never waits for the lookup. */
export async function answerFromServer(
  request: Request,
  origin: string | undefined,
  patience: Patience,
  waitUntil: (work: Promise<unknown>) => void
): Promise<Answer> {
  const url = new URL(request.url)
  const server = origin ?? `https://${url.host}`
  const asked = ask(forServer(request, origin), PATIENCE[patience])
  const wasDown = knownDown(url.origin)
  waitUntil(learn(asked, wasDown, url.origin, server).catch(() => {}))
  const answer = await Promise.race([
    asked,
    untilKnownDown(asked, wasDown, url.origin),
  ])
  if (!answer) {
    waitUntil(asked.then((late) => late?.body?.cancel()))
  }
  return answer
}

/** On doseg.hr this is the request itself. */
export function forServer(
  request: Request,
  origin: string | undefined
): Request {
  const { pathname, search } = new URL(request.url)
  return origin ? new Request(origin + pathname + search, request) : request
}
