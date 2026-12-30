import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import type { IncomingMessage, ServerResponse } from "node:http"
import { join } from "node:path"

import { expect, test as base } from "@playwright/test"
import type { Page } from "@playwright/test"

import { lineViews } from "@/lib/changes"
import type { ChangeList } from "@/lib/changes"
import { parseJson } from "@/lib/json"

import { BASE_URL } from "./env"
import { CSP } from "./test"

// A rider's second visit in a real browser: docs/stored-pages.md. The worker's
// rules one by one are in lib/stored-pages/worker.test.ts.

/** Stands between the browser and the app, to be the next deploy, a dead
 *  signal, or the switch. */
async function startServer() {
  const live = {
    /** Answers instead of the app. */
    build: null as null | { build: string; storedPages: boolean },
    down: false,
    /** Applied to line pages, as a new timetable would be. */
    edit: (html: string) => html,
    asked: [] as Array<string>,
    /** Holds the answer about the build until it resolves. */
    hold: Promise.resolve(),
    /** Answers this page with something else, or not at all. Dropping it would
     *  not do: browsers ask again by themselves, many times in a moment. */
    fails: "",
    hangs: "",
    /** Holds every other answer too. */
    holdAll: false,
  }
  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const path = request.url ?? "/"
    live.asked.push(path)
    if (path === live.hangs) {
      return
    }
    if (path === live.fails) {
      response.setHeader("content-type", "text/html")
      response.end("<h1>Prijava na wifi</h1>")
      return
    }
    if (live.down) {
      response.destroy()
      return
    }
    if (path === "/api/build" || live.holdAll) {
      await live.hold
    }
    // A build without this worker, or with it switched off, has no such file.
    if (path === "/sw.js" && live.build?.storedPages === false) {
      response.writeHead(404).end()
      return
    }
    if (path === "/api/build" && live.build) {
      response.setHeader("content-type", "application/json")
      response.end(JSON.stringify(live.build))
      return
    }
    // Without these a tap gets HTML, and Next loads the page anew instead.
    const next = Object.entries(request.headers).filter(
      ([name]) => name === "rsc" || name.startsWith("next-")
    )
    const page = await fetch(BASE_URL + path, {
      redirect: "manual",
      headers: Object.fromEntries(
        next.map(([name, value]) => [name, String(value)])
      ),
    })
    const headers = Object.fromEntries(page.headers)
    delete headers["content-encoding"]
    delete headers["content-length"]
    delete headers["transfer-encoding"]
    const html = headers["content-type"]?.startsWith("text/html")
    response.writeHead(page.status, {
      ...headers,
      ...(html && { "content-security-policy": CSP }),
    })
    const body = Buffer.from(await page.arrayBuffer())
    response.end(html ? live.edit(body.toString()) : body)
  }
  const server = createServer((request, response) => {
    void answer(request, response)
  })
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve)
  })
  const address = server.address()
  if (address === null || typeof address === "string") {
    throw new Error("The test server has no port")
  }
  const close = () => {
    server.closeAllConnections()
    server.close()
  }
  return { live, url: `http://127.0.0.1:${address.port}`, close }
}

type Site = Awaited<ReturnType<typeof startServer>>

const test = base.extend<{ site: Site; problems: Array<string> }>({
  site: async ({ context }, provide) => {
    const site = await startServer()
    await context.route(
      (url) => url.hostname !== "127.0.0.1",
      (route) => route.abort()
    )
    await provide(site)
    site.close()
  },
  problems: async ({ page }, provide) => {
    const problems: Array<string> = []
    page.on("pageerror", (error) => {
      // How WebKit reports the requests that these tests abort.
      if (!error.message.endsWith("due to access control checks.")) {
        problems.push(error.message)
      }
    })
    page.on("console", (message) => {
      if (/hydrat|Content Security Policy/iu.test(message.text())) {
        problems.push(message.text())
      }
    })
    await provide(problems)
  },
})
test.use({ serviceWorkers: "allow", viewport: { width: 390, height: 800 } })

const top = (page: Page) => page.locator("section").first()
const time = (page: Page) =>
  top(page)
    .getByText(/^\d\d:\d\d\*?$/u)
    .first()
const title = (page: Page) => page.getByRole("heading", { level: 1 })

/** How often the page has reported a paint. Playwright's clock empties
 *  performance.getEntriesByType(), an observer still hears of it. */
const paints = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        new PerformanceObserver((list) =>
          resolve(list.getEntries().length)
        ).observe({ type: "paint", buffered: true })
        setTimeout(resolve, 500, 0)
      })
  )

/** React complains about markup it does not expect when it takes a page over. */
async function hydrated(page: Page) {
  await expect
    .poll(() =>
      title(page).evaluate((node) =>
        Object.keys(node).some((key) => key.startsWith("__reactFiber"))
      )
    )
    .toBe(true)
}

/** First visit: the worker installs and stores the page. */
async function visitOnce(page: Page, url: string) {
  await page.goto(url)
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const names = await caches.keys()
        const stores = await Promise.all(names.map((name) => caches.open(name)))
        const keys = await Promise.all(stores.map((store) => store.keys()))
        return keys.flat().length
      })
    )
    .toBeGreaterThanOrEqual(2)
}

/** Publishes a build whose line pages read differently. */
function publish(site: Site) {
  site.live.build = { build: "the-next-build", storedPages: true }
  site.live.edit = (html) =>
    html
      .replaceAll("Svi polasci, oba smjera.", "Novi vozni red.")
      .replaceAll(/(\\"b\\":\\")[\w-]+/gu, "$1the-next-build")
}

test("the title shows at once, the departures once the server confirms", async ({
  page,
  site,
  problems,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-28T09:00:00+01:00"))
  await visitOnce(page, `${site.url}/linije/109`)
  const expected = await top(page).innerText()
  const confirm = Promise.withResolvers<void>()
  site.live.hold = confirm.promise
  site.live.asked.length = 0

  await page.goto(`${site.url}/linije/109`, { waitUntil: "commit" })
  await expect(title(page)).toBeVisible()
  // Not only there but painted, which WebKit puts off for a short text.
  await expect.poll(() => paints(page)).toBeGreaterThan(0)
  await expect(page.locator("#vozni-red")).toHaveCount(0)
  await expect(time(page)).toHaveCount(0)

  confirm.resolve()
  await expect(time(page)).toBeVisible()
  expect(await top(page).innerText()).toBe(expected)
  expect(site.live.asked).toContain("/api/build")
  expect(site.live.asked).not.toContain("/linije/109")
  // React took the page over: the timetable tabs answer.
  await hydrated(page)
  const sunday = page.getByRole("button", { name: "nedjelja", exact: true })
  await sunday.click()
  await expect(sunday).toHaveAttribute("aria-pressed", "true")
  expect(problems).toEqual([])
})

/** The timetable once React has added New Year's own tab; the departures above
 *  it are on the screen before that. */
async function holidayTimetable(page: Page) {
  await expect(
    page.getByRole("button", { name: "danas", exact: true })
  ).toHaveAttribute("aria-pressed", "true")
  return page.locator("#vozni-red").innerText()
}

test("a page stored before midnight opens on the new day", async ({
  page,
  site,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-30T23:50:00+01:00"))
  await visitOnce(page, `${site.url}/linije/109`)
  await page.clock.setFixedTime(new Date("2027-01-01T10:00:00+01:00"))
  await page.goto(`${site.url}/linije/109`)
  await expect(top(page).getByText("petak 10:00")).toBeVisible()
  const stored = await top(page).innerText()
  const timetable = await holidayTimetable(page)

  await page.evaluate(async () => {
    const all = await navigator.serviceWorker.getRegistrations()
    await Promise.all(all.map((worker) => worker.unregister()))
  })
  await page.goto(`${site.url}/linije/109`)
  await expect(top(page).getByText("petak 10:00")).toBeVisible()
  expect(stored).toBe(await top(page).innerText())
  expect(timetable).toBe(await holidayTimetable(page))
})

const { checked, changes } = parseJson<ChangeList>(
  readFileSync(
    join(import.meta.dirname, "..", "lib", "suspensions.json"),
    "utf8"
  )
)
/** ZET's next change on a line that begins on a known day. */
const begins = changes
  .flatMap((change) =>
    change.night
      ? []
      : lineViews(change, checked.slice(0, 10))
          .filter(({ date, from }) => !date && from > checked.slice(0, 10))
          .flatMap(({ from }) =>
            change.lines.map(({ broj }) => ({ broj, from }))
          )
  )
  .at(0)

/** First and last day of each notice on the screen. */
const notices = (page: Page) =>
  page
    .locator("[data-from]:visible")
    .evaluateAll((all: Array<HTMLElement>) =>
      all.map((e) => [e.dataset.from ?? "", e.dataset.until ?? ""])
    )

test("a notice on a stored page is for the day it is opened", async ({
  page,
  site,
}) => {
  if (!begins) {
    test.skip(true, "The list has no change that is still to come")
    return
  }
  const { broj, from } = begins
  const noon = Date.parse(`${from}T12:00:00+01:00`)
  await page.clock.setFixedTime(new Date(noon - 86_400_000))
  await visitOnce(page, `${site.url}/linije/${broj}`)
  expect((await notices(page)).map(([first]) => first)).not.toContain(from)

  site.live.asked.length = 0
  await page.clock.setFixedTime(new Date(noon))
  await page.goto(`${site.url}/linije/${broj}`)
  await hydrated(page)
  const shown = await notices(page)
  expect(shown.map(([first]) => first)).toContain(from)
  expect(shown.every(([first, last]) => first <= from && from <= last)).toBe(
    true
  )
  expect(site.live.asked).not.toContain(`/linije/${broj}`)
})

test("after a new timetable the old one is never on the screen", async ({
  page,
  site,
}) => {
  await visitOnce(page, `${site.url}/linije/109`)
  publish(site)
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.body?.innerText.includes("Svi polasci")) {
        console.error("old timetable on screen")
      }
    }).observe(document, { childList: true, subtree: true })
  })
  const seen: Array<string> = []
  page.on("console", (message) => seen.push(message.text()))
  await page.goto(`${site.url}/linije/109`)
  await expect(page.getByText("Novi vozni red.")).toBeVisible()
  expect(seen).not.toContain("old timetable on screen")
})

const comeBack = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))

test("a tab left open moves to the new timetable when the rider returns", async ({
  page,
  site,
}) => {
  await visitOnce(page, `${site.url}/linije/109`)
  await hydrated(page)
  await expect(page.getByText("Svi polasci, oba smjera.")).toBeVisible()

  // Nothing new: the tab is left alone.
  await page.evaluate(() => Object.assign(window, { sameTab: true }))
  const answered = page.waitForResponse("**/api/build")
  await comeBack(page)
  await answered
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => "sameTab" in window)).toBe(true)

  publish(site)
  await comeBack(page)
  await expect(page.getByText("Novi vozni red.")).toBeVisible()
  await expect(page.getByText("Svi polasci, oba smjera.")).toHaveCount(0)
})

test("a tap in an open tab ends on the new timetable", async ({
  page,
  site,
}) => {
  await visitOnce(page, `${site.url}/linije`)
  await hydrated(page)
  publish(site)
  await page.locator('a[href="/linije/109"]:visible').first().click()
  await expect(page).toHaveURL(/\/linije\/109$/u)
  await expect(page.getByText("Novi vozni red.")).toBeVisible()
})

const at = (clock: string) => new Date(`2026-12-28T${clock}:00+01:00`)
// Next keeps the page before a tap in the document, hidden.
const note = (page: Page) =>
  page.getByText(/^Nema veze/u).filter({ visible: true })

/** Line 109, open and confirmed at 9:00. */
async function openAtNine(page: Page, site: Site) {
  await page.clock.setFixedTime(at("09:00"))
  await visitOnce(page, `${site.url}/linije/109`)
  await hydrated(page)
  await expect(time(page)).toBeVisible()
}

/** Holds the server's answers until the returned function is called. */
function silence(site: Site) {
  const { promise, resolve } = Promise.withResolvers<void>()
  site.live.hold = promise
  return resolve
}

test("a tab left open holds its times back until the server confirms them", async ({
  page,
  site,
  problems,
}) => {
  await openAtNine(page, site)
  await page.locator("#vozni-red").scrollIntoViewIfNeeded()
  const place = await page.evaluate(() => window.scrollY)
  const answer = silence(site)
  await page.clock.setFixedTime(at("09:11"))
  await comeBack(page)
  await expect(time(page)).toBeHidden()
  await expect(page.locator("#vozni-red")).toBeHidden()
  await expect(title(page)).toBeVisible()
  await expect(note(page)).toHaveCount(0)
  answer()
  await expect(time(page)).toBeVisible()
  expect(await page.evaluate(() => window.scrollY)).toBe(place)
  expect(problems).toEqual([])
})

test("a tab left open never shows the old timetable again", async ({
  page,
  site,
}) => {
  await openAtNine(page, site)
  publish(site)
  const answer = silence(site)
  await page.clock.setFixedTime(at("09:11"))
  await comeBack(page)
  await expect(page.getByText("Svi polasci, oba smjera.")).toBeHidden()
  answer()
  await expect(page.getByText("Novi vozni red.")).toBeVisible()
})

test("a tap within 10 minutes of the last check does not wait", async ({
  page,
  site,
}) => {
  await openAtNine(page, site)
  await page.evaluate(() => Object.assign(window, { sameTab: true }))
  silence(site)
  await page.clock.setFixedTime(at("09:09"))
  await page.locator('a[href="/linije"]:visible').first().click()
  await expect(page).toHaveURL(/\/linije$/u)
  await expect(page.locator('a[href="/linije/109"]').first()).toBeVisible()
  // Nor does it start to wait when the server stays silent.
  await page.waitForTimeout(6000)
  expect(await page.evaluate(() => "sameTab" in window)).toBe(true)
  await expect(page.locator('a[href="/linije/109"]').first()).toBeVisible()
  await expect(note(page)).toHaveCount(0)
})

test("without a signal an open tab says when its times were checked", async ({
  page,
  site,
}) => {
  await openAtNine(page, site)
  site.live.down = true
  await page.clock.setFixedTime(at("09:30"))
  await comeBack(page)
  await expect(note(page)).toBeInViewport()
  await expect(note(page)).toContainText("zadnji put provjeren u 09:00.")
  await expect(time(page)).toBeVisible()

  site.live.down = false
  await page.getByRole("button", { name: "Pokušaj ponovno" }).click()
  await expect(note(page)).toHaveCount(0)
  await expect(time(page)).toBeVisible()
})

test("a page opened by a tap shows only its top when nobody can be asked", async ({
  page,
  site,
}) => {
  await openAtNine(page, site)
  // The page itself arrives, the answer about the build is no answer.
  site.live.build = { build: "", storedPages: true }
  await page.evaluate(() => Object.assign(window, { sameTab: true }))
  await page.clock.setFixedTime(at("09:30"))
  await page.locator('a[href="/linije"]:visible').first().click()
  await expect(page).toHaveURL(/\/linije$/u)
  await expect(note(page)).toHaveText(
    "Nema veze, pa ne možemo provjeriti vozni red. Pokušaj ponovno"
  )
  await expect(page.locator('a[href="/linije/109"]').first()).toBeHidden()
  expect(await page.evaluate(() => "sameTab" in window)).toBe(true)

  site.live.build = null
  await page.getByRole("button", { name: "Pokušaj ponovno" }).click()
  await expect(page.locator('a[href="/linije/109"]').first()).toBeVisible()
  await expect(note(page)).toHaveCount(0)
})

test("without a signal no time outlives its service day", async ({
  page,
  site,
}) => {
  await openAtNine(page, site)
  site.live.down = true
  await page.clock.setFixedTime(new Date("2026-12-29T03:01:00+01:00"))
  await comeBack(page)
  await expect(note(page)).toContainText("ne možemo provjeriti")
  await expect(time(page)).toBeHidden()
})

for (const holdAll of [false, true]) {
  // Playwright's WebKit keeps no fonts between pages, so with every answer
  // held it is a phone that has lost its cache.
  test(`a stored page tells the rider when ${holdAll ? "the server" : "the check"} stays silent`, async ({
    page,
    site,
    problems,
  }) => {
    await openAtNine(page, site)
    const answer = silence(site)
    site.live.holdAll = holdAll
    await page.goto(`${site.url}/linije/109`, { waitUntil: "commit" })
    await expect(title(page)).toBeVisible()
    await expect(note(page)).toBeVisible({ timeout: 8000 })
    await expect(time(page)).toHaveCount(0)
    await expect(page.getByRole("link", { name: "Pokušaj" })).toBeVisible()
    await expect.poll(() => paints(page)).toBeGreaterThan(0)
    // The document has ended: WebKit may not paint one that stays open.
    expect(await page.evaluate(() => document.readyState)).not.toBe("loading")
    // The note asks again by itself.
    site.live.holdAll = false
    answer()
    await expect(time(page)).toBeVisible()
    await expect(note(page)).toHaveCount(0)
    await hydrated(page)
    expect(problems).toEqual([])
  })
}

test("a page that keeps failing is not loaded over and over", async ({
  page,
  site,
}) => {
  await visitOnce(page, `${site.url}/karta`)
  site.live.fails = "/karta"
  site.live.asked.length = 0
  const loads = () => site.live.asked.filter((path) => path === "/karta").length
  await page.goto(`${site.url}/karta`)
  await expect(note(page)).toBeVisible()
  // By itself once after 3 seconds, and then not before 10 more.
  await expect.poll(loads).toBe(2)
  await page.waitForTimeout(8000)
  expect(loads()).toBe(2)

  // The rider does not have to wait.
  site.live.fails = ""
  await page.getByRole("link", { name: "Pokušaj ponovno" }).click()
  await expect(title(page)).toBeAttached()
  await expect(note(page)).toHaveCount(0)
  expect(loads()).toBe(3)
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0)
})

test("a map page that never arrives ends in the note", async ({
  page,
  site,
}) => {
  await visitOnce(page, `${site.url}/karta`)
  site.live.hangs = "/karta"
  await page.goto(`${site.url}/karta`, { waitUntil: "commit" })
  await expect(note(page)).toBeVisible({ timeout: 13_000 })
})

test("without a signal it says so, and loads when the signal is back", async ({
  page,
  context,
  site,
}) => {
  await visitOnce(page, `${site.url}/linije/109`)
  await context.setOffline(true)
  site.live.down = true
  await page.goto(`${site.url}/linije/109`)
  await expect(title(page)).toBeVisible()
  await expect(page.getByText("Nema veze")).toBeVisible()
  await expect(time(page)).toHaveCount(0)

  site.live.down = false
  await context.setOffline(false)
  await expect(time(page)).toBeVisible()
})

test("switched off, it removes itself on the next visit", async ({
  page,
  site,
}) => {
  await visitOnce(page, `${site.url}/linije/109`)
  site.live.build = { build: "any", storedPages: false }
  await page.goto(`${site.url}/linije/109`)
  await expect(time(page)).toBeVisible()
  expect(await page.evaluate(() => caches.keys())).toEqual([])
})

/** The list on the server changes, and with it the build. */
function publishList(site: Site) {
  publish(site)
  const { edit } = site.live
  site.live.edit = (html) => edit(html).replaceAll("od 2017.", "od 2018.")
}

/** Goes back to a page as to the browser's own copy. Playwright switches the
 *  browser's cache off here, so the server gives out the old page once more. */
async function openCopy(page: Page, site: Site) {
  await page.goto("about:blank")
  site.live.asked.length = 0
  const { edit } = site.live
  site.live.edit = (html) => {
    site.live.edit = edit
    return html
  }
  await page.goBack({ waitUntil: "commit" })
}

test("a copy the browser kept waits for the server before it shows a list", async ({
  page,
  site,
}) => {
  await page.goto(`${site.url}/promjene`)
  await expect(title(page)).toBeVisible()
  publishList(site)
  const answer = silence(site)
  await openCopy(page, site)
  await expect(page.locator("template[data-timetable-cut]")).toHaveCount(1)
  await expect.poll(() => site.live.asked).toContain("/api/build")
  await expect(title(page)).toBeHidden()
  await expect(page.getByText("od 2017.", { exact: true })).toBeHidden()
  answer()
  await expect(page.getByText("od 2018.", { exact: true })).toBeVisible()
  await expect(title(page)).toBeVisible()
})

test("a copy the browser kept says so when nobody can be asked", async ({
  page,
  site,
  problems,
}) => {
  await page.goto(`${site.url}/promjene`)
  await expect(title(page)).toBeVisible()
  silence(site)
  await openCopy(page, site)
  await expect(note(page)).toContainText("ne možemo provjeriti popis", {
    timeout: 10_000,
  })
  await expect(title(page)).toBeHidden()
  expect(problems).toEqual([])
})

test("going back to a stored page asks once", async ({ page, site }) => {
  await visitOnce(page, `${site.url}/linije/109`)
  await openCopy(page, site)
  await expect(time(page)).toBeVisible()
  await hydrated(page)
  await expect(page.locator("html")).not.toHaveAttribute("data-timetable-held")
  expect(site.live.asked.filter((path) => path === "/api/build")).toHaveLength(
    1
  )
})

test("going back to a stored page shows its note when the server is silent", async ({
  page,
  site,
}) => {
  await visitOnce(page, `${site.url}/linije/109`)
  silence(site)
  await openCopy(page, site)
  await expect(note(page)).toBeVisible({ timeout: 10_000 })
  await expect(time(page)).toHaveCount(0)
})

test("a page from the server never waits", async ({ page, site, problems }) => {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      performance.mark("held")
    }).observe(document, {
      attributeFilter: ["data-timetable-held"],
      subtree: true,
    })
  })
  const url = `${site.url}/promjene`
  for (const open of [
    () => page.goto(url),
    () => page.goto(url),
    () => page.reload(),
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one visit after another
    await open()
    // oxlint-disable-next-line no-await-in-loop
    await hydrated(page)
    // oxlint-disable-next-line no-await-in-loop
    const held = await page.evaluate(
      () => performance.getEntriesByName("held").length
    )
    expect(held).toBe(0)
  }
  expect(site.live.asked).not.toContain("/api/build")
  expect(problems).toEqual([])
})

test("a list opened again after 10 minutes does not wait for a slow check", async ({
  page,
  site,
}) => {
  const url = `${site.url}/promjene`
  await page.goto(url)
  await hydrated(page)
  silence(site)
  site.live.asked.length = 0
  // Playwright's clock would take performance.navigation away.
  await page.addInitScript(() => {
    const { now } = Date
    Date.now = () => now() + 11 * 60_000
  })
  await page.goto(url)
  await expect(page.locator("html")).not.toHaveAttribute("data-timetable-held")
  await expect(title(page)).toBeVisible()
  await expect(page.getByText("od 2017.", { exact: true })).toBeVisible()
  // Nor does the note come when the check stays without an answer.
  await page.waitForTimeout(6000)
  await expect(title(page)).toBeVisible()
  await expect(note(page)).toHaveCount(0)
  expect(site.live.asked).not.toContain("/api/build")
})

for (const path of [
  "/",
  "/linije",
  "/linije/128",
  "/stanice/trg-bana-j-jelacica",
  "/karta",
]) {
  test(`${path} opens again as it was`, async ({ page, site, problems }) => {
    await visitOnce(page, site.url + path)
    await hydrated(page)
    await page.goto(site.url + path)
    await hydrated(page)
    await expect(page.locator("template[data-timetable-cut]")).toHaveCount(1)
    expect(problems).toEqual([])
  })
}
