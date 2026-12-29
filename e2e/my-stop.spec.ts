import type { Page } from "@playwright/test"

import { expect, test, timetableMorning } from "./test"

// Runs on the committed timetable, so it asserts behaviour, never exact times:
// app/linije/stop-times.test.ts covers those.
const TIME = /^\d\d:\d\d\*?$/u

const top = (page: Page) => page.locator("section").first()
const row = (page: Page, stop: string) =>
  page.locator("#stanice ~ section li").filter({ hasText: stop }).first()

/** Opens a page and waits until React has taken over from the inline script:
 *  taps do nothing before that. */
async function open(page: Page, path: string) {
  await page.goto(path)
  await expect(page.locator("div.peer")).toHaveCount(0)
}

test.use({ viewport: { width: 320, height: 660 }, hasTouch: true })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(timetableMorning())
})

test("a stop tapped in the list answers in place, at the top and next time", async ({
  page,
}) => {
  await open(page, "/linije/109")
  await expect(top(page).getByText("s terminala Črnomerec")).toBeVisible()
  await expect(top(page).getByText(TIME).first()).toBeVisible()

  await page.getByRole("link", { name: "odaberi s popisa" }).tap()
  const selska = row(page, "Selska")
  await selska.getByRole("button").tap()
  await expect(selska.getByText(TIME)).toBeInViewport({ ratio: 1 })
  await expect(page).toHaveURL("/linije/109?stanica=selska")
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    /\/linije\/109$/u
  )

  await open(page, "/linije/109")
  await expect(top(page).getByText("Selska", { exact: true })).toBeVisible()
  await expect(top(page).getByText("smjer Dugave")).toBeVisible()
  await expect(top(page).getByText("smjer Črnomerec")).toBeVisible()
  await expect(page).toHaveURL("/linije/109?stanica=selska")

  await page.getByRole("button", { name: "ukloni" }).tap()
  await expect(top(page).getByText("s terminala Dugave")).toBeVisible()
  await expect(page).toHaveURL("/linije/109")
})

test("a shared stop opens without replacing the remembered one", async ({
  page,
}) => {
  await open(page, "/linije/109")
  await row(page, "Selska").getByRole("button").tap()
  await open(page, "/linije/109?stanica=sopot")
  await expect(top(page).getByText("Sopot", { exact: true })).toBeVisible()
  await open(page, "/linije/109")
  await expect(top(page).getByText("Selska", { exact: true })).toBeVisible()
  await open(page, "/linije/109?stanica=nema-je")
  await expect(top(page).getByText("Selska", { exact: true })).toBeVisible()
})

test("picking works from the keyboard and offline", async ({
  page,
  context,
}) => {
  await open(page, "/linije/109")
  await expect(top(page).getByText(TIME).first()).toBeVisible()
  await context.setOffline(true)
  const sopot = row(page, "Sopot").getByRole("button")
  await sopot.press("Space")
  await expect(sopot).toHaveAttribute("aria-pressed", "true")
  await expect(top(page).getByText("Sopot", { exact: true })).toBeVisible()
  await sopot.press("Enter")
  await expect(sopot).toHaveAttribute("aria-pressed", "false")
})

test.describe("najbliža stanica", () => {
  test("picks the stop next to the rider", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"])
    await context.setGeolocation({ latitude: 45.8003, longitude: 15.9427 })
    await open(page, "/linije/109")
    await page.getByRole("button", { name: "najbliža stanica" }).tap()
    await expect(page.getByText(/ je \d+ m od tebe\.$/u)).toBeVisible()
    await expect(page).toHaveURL(/\?stanica=/u)
  })

  test("finds the stop when tapped before the page has loaded", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["geolocation"])
    await context.setGeolocation({ latitude: 45.8003, longitude: 15.9427 })
    const { promise: held, resolve: release } = Promise.withResolvers<void>()
    await page.route("**/_next/static/chunks/**/*.js", async (route) => {
      await held
      await route.fallback()
    })
    await page.goto("/linije/109", { waitUntil: "commit" })
    await page.getByRole("button", { name: "najbliža stanica" }).tap()
    await expect(page.getByRole("button", { name: "tražim te" })).toBeVisible()
    release()
    await expect(page.getByText(/ je \d+ m od tebe\.$/u)).toBeVisible()
    await expect(page).toHaveURL(/\?stanica=/u)
  })

  test("asks first when the rider is far away", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"])
    await context.setGeolocation({ latitude: 45.89, longitude: 16.1 })
    await open(page, "/linije/109")
    await page.getByRole("button", { name: "najbliža stanica" }).tap()
    const offer = page.getByRole("button", { name: /^prikaži polaske/u })
    await expect(offer).toBeVisible()
    await expect(page).toHaveURL("/linije/109")
    await offer.tap()
    await expect(page).toHaveURL(/\?stanica=/u)
  })

  test("leaves the terminals in place when denied", async ({ page }) => {
    await open(page, "/linije/109")
    await page.getByRole("button", { name: "najbliža stanica" }).tap()
    await expect(
      page.getByText("Preglednik ne dopušta pristup lokaciji.")
    ).toBeVisible()
    await expect(top(page).getByText("s terminala Dugave")).toBeVisible()
  })
})

test("one day of the timetable shows at a time, every table is in the HTML", async ({
  page,
  request,
}) => {
  const html = await (await request.get("/linije/109")).text()
  expect(html.match(/>sat</gu)).toHaveLength(3)

  await open(page, "/linije/109")
  const heads = page.locator("#vozni-red").getByText("sat", { exact: true })
  await expect(heads.filter({ visible: true })).toHaveCount(1)
  const sunday = page.getByRole("button", { name: "nedjelja", exact: true })
  await sunday.tap()
  await expect(sunday).toHaveAttribute("aria-pressed", "true")
  await expect(heads.filter({ visible: true })).toHaveCount(1)
})

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false })
  test("stops link to their pages and every table is open", async ({
    page,
  }) => {
    await page.goto("/linije/109")
    await expect(row(page, "Selska").getByRole("link")).toHaveAttribute(
      "href",
      "/stanice/selska"
    )
    await expect(
      page
        .locator("#vozni-red")
        .getByText("sat", { exact: true })
        .filter({ visible: true })
    ).toHaveCount(3)
    await expect(page.getByText("--:--")).toHaveCount(2)
    await expect(page.getByText("--:--").filter({ visible: true })).toHaveCount(
      0
    )
  })
})

for (const line of ["8", "31", "109", "148", "150", "172", "207", "268"]) {
  test(`linija ${line} fits a 320px screen`, async ({ page }) => {
    await open(page, `/linije/${line}`)
    await expect(page.locator("time").first()).toBeVisible()
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth
    )
    expect(width).toBe(320)
  })
}
