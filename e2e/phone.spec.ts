import type { Page } from "@playwright/test"

import { E2E_NOW } from "./env"
import { expect, test, timetableMorning } from "./test"

// Runs on an Android phone (Chromium) and an iPhone (WebKit).

// CI draws the map in software. At a phone's real density it has about 7 to 9
// times the pixels, and a tap can take half of the 30s limit.
test.use({ deviceScaleFactor: 1 })

const JELACIC = { latitude: 45.8131, longitude: 15.9775 }
const SPLIT = { latitude: 43.5081, longitude: 16.4402 }

const startButton = (page: Page) =>
  page.getByRole("button", { name: "Kreni od moje lokacije" })
const sheetToggle = (page: Page) =>
  page
    .getByRole("dialog", { name: "Doseg" })
    .getByRole("button", { name: /detalje dosega/u })

test.describe("/karta start", () => {
  test("goes from the rider's location to a reach in one tap", async ({
    context,
    page,
  }) => {
    await context.grantPermissions(["geolocation"])
    await context.setGeolocation(JELACIC)
    await page.goto("/karta?t=08:00")
    await expect(startButton(page)).toBeInViewport({ ratio: 1 })
    await startButton(page).tap()
    await expect(sheetToggle(page)).toContainText(/\d+ km² za 30 min/u)
    await expect(page).toHaveURL(/lat=45\.8131&lon=15\.9775/u)
    await expect(startButton(page)).toHaveCount(0)
  })

  test("says what to do when location is refused", async ({ page }) => {
    await page.addInitScript(() => {
      navigator.geolocation.getCurrentPosition = (_, onError) =>
        onError?.({
          code: 1,
          message: "",
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        })
    })
    await page.goto("/karta")
    await startButton(page).tap()
    await expect(
      page.getByText("Preglednik ne dijeli lokaciju").filter({ visible: true })
    ).toBeVisible()
    await expect(page).toHaveURL("/karta")
  })

  test("stays on Zagreb when the rider is in another city", async ({
    context,
    page,
  }) => {
    await context.grantPermissions(["geolocation"])
    await context.setGeolocation(SPLIT)
    await page.goto("/karta")
    await startButton(page).tap()
    await expect(
      page.getByText("Izvan si područja").filter({ visible: true })
    ).toBeVisible()
    await expect(page).toHaveURL("/karta")
  })

  test("keeps every suggestion above the keyboard and the map controls", async ({
    page,
  }) => {
    await page.route("**/api/geocode?*", (route) =>
      route.fulfill({
        json: [1, 2, 3, 4, 5].map((n) => ({
          display_name: `Ilica ${n}, Donji grad`,
          lat: JELACIC.latitude,
          lon: JELACIC.longitude,
          kind: "address",
        })),
      })
    )
    await page.goto("/karta")
    await page.waitForLoadState("networkidle")
    await page.getByRole("textbox", { name: "Polazište" }).fill("Ilica")
    const last = page.getByRole("button", { name: /Ilica 5/u })
    await expect(last).toBeVisible()
    await page.evaluate(() => {
      const viewport = window.visualViewport!
      Object.defineProperty(viewport, "height", { get: () => 320 })
      viewport.dispatchEvent(new Event("resize"))
    })
    await last.scrollIntoViewIfNeeded()
    const box = (await last.boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual(320)
    await last.tap()
    await expect(page).toHaveURL(/lat=45\.8131/u)
  })
})

test("/karta: picking an address works when the browser blocks storage", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("blocked", "QuotaExceededError")
    }
  })
  await page.route("**/api/geocode?*", (route) =>
    route.fulfill({
      json: [
        {
          display_name: "Ilica 5, Donji grad",
          lat: JELACIC.latitude,
          lon: JELACIC.longitude,
          kind: "address",
        },
      ],
    })
  )
  await page.goto("/karta?t=08:00")
  await page.getByRole("textbox", { name: "Polazište" }).fill("Ilica 5")
  await page.getByRole("button", { name: /Ilica 5/u }).tap()
  await expect(page).toHaveURL(/lat=45\.8131&lon=15\.9775/u)
})

test("/karta: focus skips the collapsed sheet and returns to its bar", async ({
  page,
}) => {
  await page.goto("/karta?lat=45.81310&lon=15.97750&t=08:00&m=30")
  const toggle = sheetToggle(page)
  await expect(toggle).toContainText(/\d+ km²/u)
  const minutes = page.getByRole("dialog").getByRole("button", { name: "15" })
  const takesFocus = () =>
    minutes.evaluate((el: HTMLElement) => {
      el.focus()
      return el === document.activeElement
    })
  expect(await takesFocus()).toBe(false)
  await toggle.click()
  await expect(minutes).toBeInViewport()
  expect(await takesFocus()).toBe(true)
  await toggle.evaluate((el: HTMLElement) => el.click())
  await expect(toggle).toBeFocused()
  expect(await takesFocus()).toBe(false)
})

test("/karta: the open sheet scrolls to its last row", async ({ page }) => {
  await page.goto("/karta?lat=45.81310&lon=15.97750&t=08:00&m=30")
  const toggle = sheetToggle(page)
  await expect(toggle).toContainText(/\d+ km²/u)
  await toggle.click()
  const last = page
    .getByRole("dialog")
    .getByRole("link", { name: "o projektu" })
  await expect(async () => {
    await last.evaluate((el) => {
      const scroller = el.closest(".overflow-y-auto")!
      scroller.scrollTop = scroller.scrollHeight
    })
    await expect(last).toBeInViewport({ ratio: 0.99, timeout: 500 })
  }).toPass()
})

test("/karta: a long route ends above the site links", async ({ page }) => {
  const from = { name: "Mihaljevac", lat: 45.8131, lon: 15.9775 }
  const to = { name: "Kamenarka", lat: 45.7997, lon: 15.9493 }
  await page.route("**/api/reverse?*", (route) =>
    route.fulfill({ json: { display_name: to.name } })
  )
  await page.route("**/api/route?*", (route) =>
    route.fulfill({
      json: {
        startTime: Date.parse("2026-11-24T08:00:00+01:00"),
        duration: 4200,
        walkDistance: 0,
        bikeDistance: 0,
        transfers: 6,
        legs: Array.from({ length: 7 }, (_, i) => ({
          mode: "TRAM",
          route: `${i + 1}`,
          from,
          to,
          duration: 600,
          distance: 3000,
          legGeometry: {
            points: "",
            coords: [
              [from.lon, from.lat],
              [to.lon, to.lat],
            ],
          },
        })),
      },
    })
  )
  await page.goto(
    `/karta?lat=${from.lat}&lon=${from.lon}&t=08:00&dlat=${to.lat}&dlon=${to.lon}`
  )
  const sheet = page.getByRole("dialog")
  const leg = sheet.getByText("Tramvaj 7", { exact: true })
  await expect(leg).toBeVisible()
  await expect(async () => {
    const step = await leg.boundingBox()
    const links = await sheet.getByRole("navigation").boundingBox()
    expect(step!.y + step!.height).toBeLessThanOrEqual(links!.y)
  }).toPass()
})

test.describe("on a phone set to another timezone", () => {
  test.use({ timezoneId: "America/New_York" })
  test("/karta: a route still shows Zagreb times", async ({ page }) => {
    await page.route("**/api/route?*", (route) =>
      route.fulfill({
        json: {
          startTime: Date.parse("2026-11-24T08:00:00+01:00"),
          duration: 1080,
          walkDistance: 0,
          bikeDistance: 0,
          transfers: 0,
          legs: [
            {
              mode: "TRAM",
              route: "17",
              from: { name: "A", lat: 45.8131, lon: 15.9775 },
              to: { name: "B", lat: 45.7997, lon: 15.9493 },
              duration: 1080,
              distance: 3000,
              legGeometry: {
                points: "",
                coords: [
                  [15.9775, 45.8131],
                  [15.9493, 45.7997],
                ],
              },
            },
          ],
        },
      })
    )
    await page.route("**/api/reverse?*", (route) =>
      route.fulfill({ json: { display_name: "Zagreb" } })
    )
    await page.goto(
      "/karta?lat=45.81310&lon=15.97750&t=08:00&dlat=45.79970&dlon=15.94930"
    )
    await expect(
      page.getByText("Polazak 08:00, dolazak 08:18").filter({ visible: true })
    ).toBeVisible()
  })
})

const ROUTE = {
  startTime: Date.parse(E2E_NOW),
  duration: 3060,
  walkDistance: 2885,
  bikeDistance: 0,
  transfers: 0,
  legs: ["WALK", "WALK", "WALK", "WALK", "WALK", "TRAM", "WALK"].map(
    (mode, i) => ({
      mode,
      route: mode === "TRAM" ? "4" : undefined,
      from: { name: `Stanica ${i}`, lat: 45.8131, lon: 15.9775 },
      to: { name: `Stanica ${i + 1}`, lat: 45.7997, lon: 15.9493 },
      duration: 437,
      distance: 400,
      legGeometry: {
        points: "",
        coords: [
          [15.9775, 45.8131],
          [15.9493, 45.7997],
        ],
      },
    })
  ),
}
const ROUTE_URL =
  "/karta?lat=45.81310&lon=15.97750&t=08:00&dlat=45.79970&dlon=15.94930"

test("/karta: going back from a route shows the reach even if it was still loading", async ({
  page,
}) => {
  const { promise: held, resolve: release } = Promise.withResolvers<void>()
  await page.route("**/api/isochrone?*", async (route) => {
    await held
    await route.fallback()
  })
  await page.route("**/api/route?*", (route) => route.fulfill({ json: ROUTE }))
  await page.route("**/api/reverse?*", (route) =>
    route.fulfill({ json: { display_name: "Zagreb" } })
  )
  await page.goto(ROUTE_URL)
  await page.getByRole("button", { name: "Natrag na doseg" }).tap()
  release()
  await expect(sheetToggle(page)).toContainText(/\d+ km² za 30 min/u)
})

test("/karta: going back after swapping a route never shows the old reach", async ({
  page,
}) => {
  const { promise: held, resolve: release } = Promise.withResolvers<void>()
  const reach = page.waitForResponse("**/api/isochrone?*")
  // Kept here: the browser may drop a response's body once the page has read it.
  let body: Buffer
  await page.route("**/api/isochrone?*", async (route) => {
    if (!route.request().url().includes("lat=45.800")) {
      const response = await route.fetch()
      body = await response.body()
      await route.fulfill({ response, body })
      return
    }
    await held
    await route.fulfill({ body })
  })
  await page.route("**/api/route?*", (route) => route.fulfill({ json: ROUTE }))
  await page.route("**/api/reverse?*", (route) =>
    route.fulfill({ json: { display_name: "Zagreb" } })
  )
  await page.goto(ROUTE_URL)
  await reach
  await page
    .getByRole("button", { name: "Zamijeni polazište i odredište" })
    .tap()
  const back = page.getByRole("button", { name: "Natrag na doseg" })
  await back.tap()
  await expect(back).toBeHidden()
  await expect(sheetToggle(page)).not.toContainText("km²")
  release()
  await expect(sheetToggle(page)).toContainText(/\d+ km² za 30 min/u)
})

test("home: recent lines and stops replace the examples without a shift", async ({
  page,
}) => {
  await page.goto("/")
  const recents = page.getByRole("region", { name: "Nedavno otvoreno" })
  const example = page.getByRole("link", { name: "Ilica 5" })
  await expect(example).toBeVisible()
  await expect(recents).toHaveCount(0)

  const stored = () =>
    page.evaluate(() => localStorage.getItem("doseg:nedavno") ?? "")
  await page.goto("/linije/109")
  await expect.poll(stored).toContain("/linije/109")
  await page.goto("/stanice/crnomerec")
  await expect.poll(stored).toContain("/stanice/crnomerec")
  await page.addInitScript(() => {
    // How far the next block sits below this one, on every frame from first paint.
    const tops = new Set<number>()
    const sample = () => {
      const box = document.querySelector("[data-nedavno]")
      const next = box?.closest("section")?.nextElementSibling
      if (box && next) {
        tops.add(
          Math.round(
            next.getBoundingClientRect().top - box.getBoundingClientRect().top
          )
        )
        document.documentElement.dataset.tops = [...tops].join(" ")
      }
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
  await page.goto("/")
  await expect(recents.getByRole("link")).toHaveText([
    /stanica\s*Črnomerec/u,
    /109/u,
  ])
  await expect(example).toBeHidden()
  await page.waitForLoadState("networkidle")
  await expect(page.locator("html")).toHaveAttribute("data-tops", /^\d+$/u)

  await recents.getByRole("link", { name: /109/u }).tap()
  await expect(page).toHaveURL("/linije/109")
  await page.goBack()
  await expect(recents.getByRole("link").first()).toContainText("109")
  await recents.getByRole("button", { name: "Obriši nedavno otvoreno" }).tap()
  await expect(recents).toHaveCount(0)
  await expect(example).toBeVisible()
  await page.reload()
  await expect(recents).toHaveCount(0)
})

test("a line opened from a stop shows that stop's departures", async ({
  page,
  request,
}) => {
  const top = page.locator("section").first()
  const html = await (await request.get("/stanice/selska")).text()
  expect(html).toContain('href="/linije/109"')
  expect(html).not.toContain("/linije/109?")

  await page.goto("/stanice/selska")
  await page.waitForLoadState("networkidle")
  await page.locator('#linije a[href="/linije/109"]').tap()
  await expect(page).toHaveURL("/linije/109?stanica=selska")
  await expect(top.getByText("Selska", { exact: true })).toBeVisible()
  await expect(top.getByText("smjer Dugave")).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL("/stanice/selska")

  await page.goto("/linije")
  await page.getByLabel("Broj linije ili mjesto").fill("selska")
  await page.getByRole("link", { name: /^109\b.*staje na: Selska/u }).tap()
  await expect(page).toHaveURL("/linije/109?stanica=selska")
  await expect(top.getByText("Selska", { exact: true })).toBeVisible()
  // Looking at a stop is not choosing it for next time.
  expect(
    await page.evaluate(() => localStorage.getItem("doseg:stanica:109"))
  ).toBeNull()
})

test("home: search works again after being offline", async ({ page }) => {
  let offline = true
  await page.route("**/api/search-index", (route) =>
    offline ? route.abort() : route.continue()
  )
  await page.goto("/")
  await page.waitForLoadState("networkidle")
  const input = page.getByLabel("Pretraži adrese, linije i stanice")
  await input.fill("150")
  await expect(page.getByText("Pretraga se nije učitala")).toBeVisible()
  offline = false
  await input.fill("107")
  await expect(page.getByRole("option", { name: /107/u }).first()).toBeVisible()
  await expect(page.getByText("Pretraga se nije učitala")).toHaveCount(0)
  await input.fill("999")
  await expect(page.getByText("Nema takve adrese")).toBeVisible()
})

/** Resolves once the menu answers a press outside it. The menu opens without
 * JavaScript, so seeing it open does not mean the page is listening yet. */
const menuIsListening = (page: Page) =>
  page.waitForFunction(() => {
    const menu = document.querySelector("details")!
    menu.open = true
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    const listening = !menu.open
    menu.open = false
    return listening
  })

test("the menu closes on Escape, on a tap outside and when focus leaves", async ({
  page,
}) => {
  await page.goto("/")
  await menuIsListening(page)
  const summary = page.locator("summary", { hasText: "izbornik" })
  const link = page.locator("details").getByRole("link", { name: "bajs" })
  const size = (await summary.boundingBox())!
  expect(size.height).toBeGreaterThanOrEqual(44)
  await summary.tap()
  await expect(link).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(link).toBeHidden()
  await expect(summary).toBeFocused()
  await summary.tap()
  await expect(link).toBeVisible()
  await page.getByRole("heading", { level: 1 }).tap()
  await expect(link).toBeHidden()
  await summary.tap()
  await expect(link).toBeVisible()
  await page.getByLabel("Pretraži adrese, linije i stanice").focus()
  await expect(link).toBeHidden()
})

test("a menu opened before the scripts load closes like any other", async ({
  page,
}) => {
  const { promise: held, resolve: release } = Promise.withResolvers<void>()
  await page.route("**/_next/static/chunks/**/*.js", async (route) => {
    await held
    await route.fallback()
  })
  await page.goto("/", { waitUntil: "commit" })
  const summary = page.locator("summary", { hasText: "izbornik" })
  const link = page.locator("details").getByRole("link", { name: "bajs" })
  await summary.tap()
  await expect(link).toBeVisible()
  release()
  // Nothing can answer a tap until the page comes alive; after that one must.
  await expect(async () => {
    await page.getByRole("heading", { level: 1 }).tap()
    await expect(link).toBeHidden({ timeout: 500 })
  }).toPass()
})

test("the menu closes when focus leaves in the moment it opens", async ({
  page,
}) => {
  await page.goto("/")
  await menuIsListening(page)
  await page.evaluate(() => {
    document.querySelector<HTMLElement>("details summary")!.click()
    document.querySelector<HTMLElement>("input[type=search]")!.focus()
  })
  await expect(
    page.locator("details").getByRole("link", { name: "bajs" })
  ).toBeHidden()
})

for (const path of [
  "/",
  "/karta",
  "/linije",
  "/stanice",
  "/stanice/crnomerec",
  "/stanice/zelena-mag-rusiscak",
  "/kvartovi",
  "/kvartovi/gornji-grad-medvescak",
  "/statistika",
  "/statistika/podaci",
  "/bajs",
  "/promjene",
]) {
  test(`${path} fits a 320px screen`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto(path)
    await page.waitForLoadState("networkidle")
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBe(320)
    // iOS zooms the page in when a field under 16px takes focus.
    expect(
      await page.evaluate(() =>
        [...document.querySelectorAll("input, select, textarea")].flatMap(
          (el) =>
            Number.parseFloat(getComputedStyle(el).fontSize) < 16
              ? [el.outerHTML.slice(0, 80)]
              : []
        )
      )
    ).toEqual([])
  })
}

for (const [path, label, search] of [
  ["/", "Pretraži adrese, linije i stanice", "**/api/adrese?*"],
  ["/karta", "Polazište", "**/api/geocode?*"],
]) {
  test(`${path} keeps what was typed before the page finished loading`, async ({
    page,
  }) => {
    const { promise: held, resolve: start } = Promise.withResolvers<void>()
    await page.route("**/api/geocode?*", (route) => route.fulfill({ json: [] }))
    await page.route("**/_next/static/chunks/**/*.js", async (route) => {
      await held
      await route.fallback()
    })
    await page.goto(path, { waitUntil: "commit" })
    const input = page.getByLabel(label).filter({ visible: true })
    await input.fill("Ilica")
    const searched = page.waitForResponse(search)
    start()
    await searched
    await expect(input).toHaveValue("Ilica")
  })
}

test("home: text typed before the page finished loading gets its suggestions", async ({
  page,
}) => {
  const { promise: held, resolve: release } = Promise.withResolvers<void>()
  await page.route("**/_next/static/chunks/**/*.js", async (route) => {
    await held
    await route.fallback()
  })
  await page.goto("/", { waitUntil: "commit" })
  const input = page.getByLabel("Pretraži adrese, linije i stanice")
  await input.tap()
  await input.fill("dugave")
  release()
  const line = page.getByRole("option", { name: /Črnomerec - Dugave/u })
  await expect(line).toBeVisible()
  await input.press("Escape")
  await expect(line).toBeHidden()
})

for (const path of [
  "/",
  "/linije",
  "/linije/31",
  "/linije/109?stanica=selska",
  "/stanice",
  "/stanice/selska",
  "/linije/128",
  "/kvartovi",
  "/promjene",
]) {
  test(`${path} fits a 320px screen with text twice as large`, async ({
    page,
  }) => {
    await page.clock.setFixedTime(timetableMorning())
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto(path)
    // What a phone's text size setting does; WebKit here has no such setting.
    await page.addStyleTag({
      content: `
        :is(.text-head, .text-body) { font-size: 32px !important }
        .text-label { font-size: 24px !important }
      `,
    })
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBe(320)
  })
}

test("the picked stop's next departures stay on one line on a 320px screen", async ({
  page,
}) => {
  await page.clock.setFixedTime(timetableMorning())
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto("/linije/109?stanica=selska")
  const row = page
    .getByRole("listitem")
    .filter({ hasText: "sve linije na ovoj stanici" })
    .locator("p.whitespace-nowrap")
  await expect(row).toHaveText(/\d\d:\d\d/u)
  // The longest label, which shows only before a day without service.
  const height = await row.evaluate((p: HTMLElement) => {
    p.children[1].textContent = "u ponedjeljak"
    return p.offsetHeight
  })
  expect(height).toBe(24)
})

for (const scale of [1, 2]) {
  test(`what a line page says without a departure fits a 320px screen, text ${scale}x`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    // E2E_NOW is before the committed timetable begins.
    await page.goto("/linije/109?stanica=selska")
    await page.addStyleTag({
      content: `
        :is(.text-head, .text-body) { font-size: ${16 * scale}px !important }
        .text-label { font-size: ${12 * scale}px !important }
      `,
    })
    // React replaces what the inline script wrote; measured in between, a row
    // is no longer on the page.
    await expect(page.locator("div.peer")).toHaveCount(0)
    const said = page
      .getByText("ne znamo, nemamo vozni red")
      .filter({ visible: true })
    await expect(said.first()).toBeVisible()
    const fits = await said.evaluateAll((rows) =>
      ["ne znamo, nemamo vozni red", "ne znamo, noćas se pomiče sat"].flatMap(
        (sentence) =>
          rows.map((row) => {
            row.textContent = sentence
            const { right, height } = row.getBoundingClientRect()
            return {
              sentence,
              inside:
                right <= 320 &&
                row.scrollWidth <= row.clientWidth &&
                document.documentElement.scrollWidth === 320,
              lines:
                height / Number.parseFloat(getComputedStyle(row).lineHeight),
              top: row.closest("li") === null,
            }
          })
      )
    )
    expect(fits.length).toBeGreaterThanOrEqual(4)
    expect(fits.filter(({ inside }) => !inside)).toEqual([])
    // Under the narrower stop list it may take a second line.
    expect(
      Math.max(...fits.flatMap(({ lines, top }) => (top ? lines : [])))
    ).toBe(scale)
  })
}

/** Opens /karta with its scripts held back and the address field tapped. */
const openKartaEarly = async (page: Page) => {
  await page.route("**/api/geocode?*", (route) =>
    route.fulfill({
      json: ["Ilica 5, Donji grad", "Ilica 50, Donji grad"].map(
        (display_name) => ({
          display_name,
          lat: JELACIC.latitude,
          lon: JELACIC.longitude,
          kind: "address",
        })
      ),
    })
  )
  const { promise: held, resolve: release } = Promise.withResolvers<void>()
  await page.route("**/_next/static/chunks/**/*.js", async (route) => {
    await held
    await route.fallback()
  })
  await page.goto("/karta", { waitUntil: "commit" })
  const input = page.getByRole("textbox", { name: "Polazište" })
  await input.tap()
  return { input, release }
}

test.describe("/karta before its scripts load", () => {
  test("an address can be found and picked", async ({ page, problems }) => {
    const { input, release } = await openKartaEarly(page)
    await input.fill("Ilica 5")
    await page.getByRole("button", { name: /^Ilica 50/u }).tap()
    await expect(input).toHaveValue("Ilica 50, Donji grad")
    await expect(page.getByText("rezultati")).toBeHidden()
    release()
    await expect(page).toHaveURL(/lat=45\.\d+&lon=15\.\d+/u)
    await expect(input).toHaveValue("Ilica 50, Donji grad")
    expect(problems).toEqual([])
  })

  test("the open list stays as it is when the page comes alive", async ({
    page,
  }) => {
    const { input, release } = await openKartaEarly(page)
    await input.fill("Ilica 5")
    const row = page.getByRole("button", { name: /^Ilica 50/u })
    await expect(row).toBeVisible()
    const list = page.locator(".pop-enter").filter({ visible: true })
    // It grows a little as it opens: measure it once it is still.
    await list.evaluate((el) =>
      Promise.all(el.getAnimations().map((animation) => animation.finished))
    )
    const [box, text] = [await list.boundingBox(), await list.innerText()]
    release()
    await expect(
      page.getByRole("button", { name: "Očisti unos" })
    ).toBeVisible()
    await expect(list).toHaveCount(1)
    expect(await list.innerText()).toBe(text)
    await expect.poll(() => list.boundingBox()).toEqual(box)
    await row.tap()
    await expect(page).toHaveURL(/lat=/u)
  })

  test("the scripts take over the search: one request each, none lost", async ({
    page,
  }) => {
    const { input, release } = await openKartaEarly(page)
    const asked: Array<string> = []
    const { promise: slow, resolve: answer } = Promise.withResolvers<void>()
    await page.route("**/api/geocode?*", async (route) => {
      const q = new URL(route.request().url()).searchParams.get("q")!
      asked.push(q)
      if (asked.length === 1) {
        await slow
      }
      await route.fallback()
    })
    // The first search is still unanswered when the page comes alive.
    await input.fill("Ilica 5")
    await expect.poll(() => asked).toEqual(["Ilica 5"])
    release()
    await expect(
      page.getByRole("button", { name: "Očisti unos" })
    ).toBeVisible()
    await expect(page.getByText("nema rezultata")).toHaveCount(0)
    const row = page.getByRole("button", { name: /^Ilica 50/u })
    await expect(row).toBeVisible()
    await expect(page.getByText("tražim…")).toHaveCount(0)
    answer()
    expect(asked).toEqual(["Ilica 5", "Ilica 5"])

    await input.fill("Savska")
    await expect.poll(() => asked).toContain("Savska")
    await input.fill("Vukovarska")
    await expect.poll(() => asked).toContain("Vukovarska")
    // Longer than the wait between a keystroke and its request.
    await page.waitForTimeout(600)
    expect(asked.slice(2)).toEqual(["Savska", "Vukovarska"])
  })

  test("my location can be picked", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"])
    await context.setGeolocation(JELACIC)
    const { release } = await openKartaEarly(page)
    await page.getByRole("button", { name: "Moja lokacija" }).first().tap()
    release()
    await expect(page).toHaveURL(/lat=/u)
  })
})

test("/karta: the minute turning during the load changes only the clock", async ({
  page,
  problems,
}) => {
  await page.route("**/api/geocode?*", (route) =>
    route.fulfill({
      json: [
        {
          display_name: "Ilica 5, Donji grad",
          lat: JELACIC.latitude,
          lon: JELACIC.longitude,
          kind: "address",
        },
      ],
    })
  )
  const { promise: held, resolve: release } = Promise.withResolvers<void>()
  await page.route("**/_next/static/chunks/**/*.js", async (route) => {
    await held
    await route.fallback()
  })
  // The server wrote the page at E2E_NOW; this phone opens it a minute later.
  await page.clock.setFixedTime(new Date(Date.parse(E2E_NOW) + 60_000))
  await page.goto("/karta", { waitUntil: "commit" })

  const time = page
    .getByRole("button", { name: "Vrijeme polaska" })
    .filter({ visible: true })
  await expect(time).toHaveText("Sada · 08:00")
  const input = page.getByRole("textbox", { name: "Polazište" })
  await input.fill("Ilica 5")
  const field = await input.elementHandle()
  // The button gets narrower when its font arrives, so measure it after that.
  await page.waitForFunction(() =>
    [...document.fonts].every(
      (font) => font.family !== "heros" || font.status === "loaded"
    )
  )
  const before = await time.boundingBox()
  await page.evaluate(() => {
    // Every time shown from here on, frame by frame.
    const seen = new Set<string>()
    const sample = () => {
      const shown = [
        ...document.querySelectorAll('[aria-label="Vrijeme polaska"]'),
      ].filter((el) => el.checkVisibility())
      seen.add(shown.map((el) => el.textContent).join(" + ") || "nothing")
      document.documentElement.dataset.times = [...seen].join(", ")
      requestAnimationFrame(sample)
    }
    sample()
  })
  release()

  await expect(time).toHaveText("Sada · 08:01")
  await expect(page.getByRole("button", { name: /Ilica 5/u })).toBeVisible()
  await expect(input).toHaveValue("Ilica 5")
  await expect(page.locator("html")).toHaveAttribute(
    "data-times",
    "Sada · 08:00, Sada · 08:01"
  )
  expect(await time.boundingBox()).toEqual(before)
  // The rider's field is the one the server sent, not a redrawn copy.
  expect(await field.evaluate((el) => el.isConnected)).toBe(true)
  expect(problems).toEqual([])
})
