import { expect, test } from "./test"

const from = { name: "Trg bana Josipa Jelačića", lat: 45.8131, lon: 15.9775 }
const to = { name: "Savska cesta", lat: 45.7997, lon: 15.9493 }
const itinerary = {
  startTime: Date.parse("2026-11-24T08:00:00+01:00"),
  duration: 1080,
  walkDistance: 0,
  bikeDistance: 0,
  transfers: 0,
  legs: [
    {
      mode: "TRAM",
      route: "17",
      from,
      to,
      duration: 1080,
      distance: 3000,
      legGeometry: {
        points: "",
        coords: [
          [from.lon, from.lat],
          [to.lon, to.lat],
        ],
      },
    },
  ],
}

for (const width of [320, 1280]) {
  test(`route 503 preserves endpoints and retries at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 660 })
    await page.route("**/api/reverse?*", (route) => {
      const lat = new URL(route.request().url()).searchParams.get("lat")
      return route.fulfill({
        json: { display_name: Number(lat) === from.lat ? from.name : to.name },
      })
    })
    const requests: Array<string> = []
    await page.route("**/api/route?*", (route) => {
      requests.push(route.request().url())
      return requests.length === 1
        ? route.fulfill({ status: 503 })
        : route.fulfill({ json: itinerary })
    })
    const url = `/karta?lat=${from.lat}&lon=${from.lon}&t=08:00&dlat=${to.lat}&dlon=${to.lon}`
    await page.goto(url)
    const retry = page.getByRole("button", { name: "pokušaj ponovno" })
    await expect(retry).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole("textbox", { name: "Polazište" })).toHaveValue(
      from.name
    )
    await expect(page.getByRole("textbox", { name: "Odredište" })).toHaveValue(
      to.name
    )
    await expect(page).toHaveURL(url)
    await retry.focus()
    await page.keyboard.press("Enter")
    await expect(
      page.getByText("Tramvaj 17", { exact: true }).filter({ visible: true })
    ).toBeVisible()
    await expect(retry).toHaveCount(0)
    await expect(page).toHaveURL(url)
    expect(requests).toHaveLength(2)
    expect(requests[1]).toBe(requests[0])
  })
}

test("/karta: says so when no route exists instead of reporting an error", async ({
  page,
}) => {
  await page.route("**/api/reverse?*", (route) =>
    route.fulfill({ json: { display_name: to.name } })
  )
  await page.route("**/api/route?*", (route) =>
    route.fulfill({ status: 404, json: { error: "Route not found" } })
  )
  await page.goto(
    `/karta?lat=${from.lat}&lon=${from.lon}&t=08:00&dlat=${to.lat}&dlon=${to.lon}`
  )
  await expect(
    page.getByText("Predaleko za javni prijevoz").filter({ visible: true })
  ).toBeVisible()
  await expect(
    page.getByRole("button", { name: "pokušaj ponovno" })
  ).toHaveCount(0)
})

test("/karta: address search says when it is down, then recovers", async ({
  page,
}) => {
  let down = true
  await page.route("**/api/geocode?*", (route) =>
    down
      ? route.fulfill({ status: 503, json: { error: "unavailable" } })
      : route.fulfill({
          json: [
            { display_name: "Ilica 5, Donji grad", ...from, kind: "address" },
          ],
        })
  )
  await page.goto("/karta")
  const input = page.getByRole("textbox", { name: "Polazište" })
  await input.fill("Ilica")
  await expect(page.getByText("pretraga trenutno ne radi")).toBeVisible()
  await expect(page.getByText("nema rezultata")).toHaveCount(0)
  down = false
  await input.fill("Ilica 5")
  await expect(page.getByRole("button", { name: /Ilica 5/u })).toBeVisible()
  await expect(page.getByText("pretraga trenutno ne radi")).toHaveCount(0)
})

for (const moment of ["before the scripts load", "while React starts"]) {
  test(`/karta: an address typed ${moment} is searched`, async ({ page }) => {
    await page.route("**/api/geocode?*", (route) =>
      route.fulfill({
        json: [
          { display_name: "Ilica 5, Donji grad", ...from, kind: "address" },
        ],
      })
    )
    const { promise: held, resolve: release } = Promise.withResolvers<void>()
    await page.route("**/_next/static/chunks/**/*.js", async (route) => {
      await held
      await route.fallback()
    })
    if (moment === "while React starts") {
      await page.addInitScript(() => {
        // React listens for focusin on the document as it starts; the page
        // comes alive only in a later task, so this types in between.
        const listen = document.addEventListener.bind(document)
        let done = false
        document.addEventListener = (
          ...args: Parameters<typeof document.addEventListener>
        ) => {
          listen(...args)
          if (args[0] !== "focusin" || done) {
            return
          }
          done = true
          queueMicrotask(() => {
            const input = [
              ...document.querySelectorAll<HTMLInputElement>(
                'input[aria-label="Polazište"]'
              ),
            ].find((el) => el.checkVisibility())!
            input.focus()
            input.setRangeText("Ilica 5")
            input.dispatchEvent(new InputEvent("input", { bubbles: true }))
            document.documentElement.dataset.typed = input.value
          })
        }
      })
    }
    await page.goto("/karta", { waitUntil: "commit" })
    const input = page.getByRole("textbox", { name: "Polazište" })
    await expect(input).toBeVisible()
    if (moment === "before the scripts load") {
      await input.fill("Ilica 5")
    }
    release()
    if (moment === "while React starts") {
      await expect(page.locator("html")).toHaveAttribute(
        "data-typed",
        "Ilica 5"
      )
    }
    await expect(page.getByRole("button", { name: /Ilica 5/u })).toBeVisible()
    await expect(input).toHaveValue("Ilica 5")
  })
}

test("Tržnica Kvatrić: directory and keyboard search identify both directions of tram 5", async ({
  page,
}) => {
  const primary = "/stanice/trznica-kvatric-donji-grad"
  await page.goto("/stanice")
  const links = page.getByRole("link", { name: /Tržnica Kvatrić/u })
  await expect(links).toHaveCount(2)
  await expect(
    links.filter({ hasText: "5 · smjer Park Maksimir" })
  ).toHaveAttribute("href", primary)
  await expect(links.filter({ hasText: "5 · smjer Prečko" })).toHaveAttribute(
    "href",
    `${primary}-2`
  )
  await links.first().click()
  await expect(
    page
      .locator('a[href="/linije/5"]')
      .filter({ hasText: "smjer Park Maksimir" })
  ).toBeVisible()
  await page.goto("/")
  const input = page.getByLabel("Pretraži adrese, linije i stanice")
  await input.fill("trznica kvatric")
  const options = page.getByRole("option")
  await expect(options.nth(0)).toContainText("5 · smjer Park Maksimir")
  await expect(options.nth(1)).toContainText("5 · smjer Prečko")
  await input.press("ArrowDown")
  await input.press("Enter")
  await expect(page).toHaveURL(`${primary}-2`)
  await expect(
    page.locator('a[href="/linije/5"]').filter({ hasText: "smjer Prečko" })
  ).toBeVisible()
})

for (const width of [320, 390]) {
  test(`Črnomerec: every line shows its full direction at ${width}px`, async ({
    page,
  }) => {
    await page.goto("/stanice/crnomerec")
    const directions = page.locator('a[href^="/linije/"]').getByText(/^smjer /u)
    await expect(
      directions.filter({ hasText: "smjer Susedgrad" })
    ).toBeVisible()
    await page.setViewportSize({ width, height: 660 })
    expect(
      await directions.evaluateAll((items) =>
        items
          .filter(
            (el) =>
              el.clientWidth === 0 ||
              el.scrollWidth > el.clientWidth ||
              el.scrollHeight > el.clientHeight
          )
          .map((el) => el.textContent)
      )
    ).toEqual([])
  })
}

for (const submit of ["Enter", "Traži"]) {
  test(`home: ${submit} never selects the previous address`, async ({
    page,
  }) => {
    const ilica = Promise.withResolvers<void>()
    await page.route("**/api/adrese?*Ilica*", async (route) => {
      await ilica.promise
      await route.continue()
    })
    await page.goto("/")
    const input = page.getByLabel("Pretraži adrese, linije i stanice")
    const old = page.getByRole("option", { name: /Savska cesta 25/u }).first()
    await input.fill("Savska cesta 25")
    await expect(old).toBeVisible()
    await input.fill("Ilica 5")
    if (submit === "Enter") {
      await input.press("Enter")
    } else {
      await page.locator('button[aria-label="Traži"]').click()
    }
    await expect(old).toHaveCount(0)
    ilica.resolve()
    await expect(
      page.getByRole("option", { name: /Ilica 5/u }).first()
    ).toBeVisible()
    await expect(page).toHaveURL("/")
    await input.press("Enter")
    await expect(page).toHaveURL("/adresa/ilica-5")
  })
}

test("home: search finds a stop by its words and a kvart by its name", async ({
  page,
}) => {
  await page.goto("/")
  const input = page.getByLabel("Pretraži adrese, linije i stanice")
  const options = page.getByRole("option")
  await input.fill("trg jelacica")
  await expect(options.first()).toContainText("Trg bana J. Jelačića")
  await expect(options.first()).toContainText("stanica")
  await input.fill("Trešnjevka")
  await expect(options.first()).toContainText(/^kvart\s*Trešnjevka - /u)
  await options.first().click()
  await expect(page).toHaveURL(/\/kvartovi\/tresnjevka-(?:jug|sjever)$/u)
})

test("home: search works with an index the browser cached before kvartovi", async ({
  page,
}) => {
  await page.route("**/api/search-index", (route) =>
    route.fulfill({
      json: { lines: [{ broj: "107", terminals: ["A", "B"] }], stops: [] },
    })
  )
  await page.goto("/")
  await page.getByLabel("Pretraži adrese, linije i stanice").fill("107")
  await expect(page.getByRole("option").first()).toContainText("107")
})

test("home: fast typing supersedes a pending geocode and a late index", async ({
  page,
}) => {
  const index = Promise.withResolvers<void>()
  const first = Promise.withResolvers<void>()
  await page.route("**/api/search-index", async (route) => {
    await index.promise
    await route.continue()
  })
  await page.route("**/api/adrese?*Savska*", async (route) => {
    await first.promise
    await route.continue()
  })
  await page.goto("/")
  const input = page.getByLabel("Pretraži adrese, linije i stanice")
  const started = page.waitForRequest("**/api/adrese?*Savska*")
  await input.fill("Savska cesta 25")
  await started
  await input.clear()
  await input.pressSequentially("Ilica 5")
  first.resolve()
  const options = page.getByRole("option")
  await expect(options.first()).toContainText("Ilica 5")
  const loaded = page.waitForResponse("**/api/search-index")
  index.resolve()
  await loaded
  await expect(options.filter({ hasText: "Savska" })).toHaveCount(0)
  await options.first().click()
  await expect(page).toHaveURL("/adresa/ilica-5")
})

for (const width of [360, 390]) {
  test(`/linije: search and every number range fit the first ${width}px screen`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 660 })
    await page.goto("/linije")
    const input = page.getByLabel("Broj linije ili mjesto")
    await expect(input).toBeInViewport({ ratio: 1 })
    const ranges = page
      .getByRole("navigation", { name: "Skoči na linije" })
      .getByRole("link")
    await expect(ranges.last()).toBeInViewport({ ratio: 1 })
    await ranges.filter({ hasText: "130-139" }).click()
    await expect(page.locator('a[href="/linije/136"]')).toBeInViewport({
      ratio: 1,
    })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBe(width)
  })
}

test("/linije: Enter opens a typed number", async ({ page }) => {
  await page.goto("/linije")
  const input = page.getByLabel("Broj linije ili mjesto")
  await input.fill("zet 109 vozni red")
  await input.press("Enter")
  await expect(page).toHaveURL("/linije/109")
})

test("/linije: a place also finds lines passing through it", async ({
  page,
}) => {
  await page.goto("/linije")
  const input = page.getByLabel("Broj linije ili mjesto")
  await input.fill("sopot")
  const results = page.getByRole("listitem").getByRole("link")
  const passing = results.filter({ hasText: "staje na: Sopot" })
  await expect(passing.first()).toBeVisible()
  await expect(results.first()).toHaveAttribute("href", "/linije/6")
  await input.press("Enter")
  await expect(results.first()).toBeFocused()
  await input.fill("")
  await expect(page.getByRole("heading", { name: "Autobusi" })).toBeVisible()
})

test("/linije: a failed stop list is retried on the next keystroke", async ({
  page,
}) => {
  // Down until told otherwise: focusing and typing while the page comes alive
  // can each ask for the list.
  let down = true
  await page.route("**/api/line-stops", (route) =>
    down ? route.abort() : route.fallback()
  )
  await page.goto("/linije")
  const input = page.getByLabel("Broj linije ili mjesto")
  await input.fill("tehnicki")
  await expect(page.getByRole("status")).toContainText("nije učitao")
  down = false
  await input.fill("tehnicki m")
  await expect(
    page
      .getByRole("link")
      .filter({ hasText: "staje na: Tehnički muzej" })
      .first()
  ).toBeVisible()
})

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false })
  test("/linije: every line is reachable from the number ranges", async ({
    page,
  }) => {
    await page.goto("/linije")
    await expect(page.getByLabel("Broj linije ili mjesto")).toBeHidden()
    await page.getByRole("link", { name: "261-269" }).click()
    await page.locator('a[href="/linije/268"]').click()
    await expect(page).toHaveURL("/linije/268")
  })
})
