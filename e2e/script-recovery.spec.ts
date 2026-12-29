import type { Page } from "@playwright/test"

import { expect, test, timetableMorning } from "./test"

// Runs on an Android phone (Chromium) and an iPhone (WebKit).

const CHUNKS = "**/_next/static/chunks/*.js*"
const bare = (url: string) => new URL(url).search === ""

/** The timetable stays readable: no error page, departures on screen. */
async function expectReadable(page: Page) {
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "Linija 109"
  )
  await expect(
    page
      .getByText(/^\d\d:\d\d[S*]*$/u)
      .filter({ visible: true })
      .first()
  ).toBeVisible()
}

/** React has taken over from the inline departures, so taps work. */
async function expectAlive(page: Page) {
  await expect(page.locator("div.peer")).toHaveCount(0)
  await page.getByRole("link", { name: "odaberi s popisa" }).tap()
  await page.locator("#stanice ~ section li").getByRole("button").nth(3).tap()
  await expect(page).toHaveURL(/\?stanica=/u)
}

const scriptsOf = async (page: Page, path: string) =>
  new Set(
    (await (await page.request.get(path)).text()).match(
      /\/_next\/static\/chunks\/[\w.~-]+\.js/gu
    )
  )

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(timetableMorning())
})

for (const which of ["every script", "only the line page's own scripts"]) {
  test(`a line page comes alive after ${which} failed twice`, async ({
    page,
  }) => {
    const shared = await scriptsOf(page, "/")
    const failures = new Map<string, number>()
    await page.route(CHUNKS, (route) => {
      const { pathname } = new URL(route.request().url())
      const failed = failures.get(pathname) ?? 0
      if (failed === 2 || (which !== "every script" && shared.has(pathname))) {
        return route.continue()
      }
      failures.set(pathname, failed + 1)
      return route.abort()
    })
    await page.goto("/linije/109")
    await expectAlive(page)
    await expectReadable(page)
    expect(failures.size).toBeGreaterThan(0)
  })
}

test("an error some cache keeps for a script does not stop the page", async ({
  page,
}) => {
  await page.route(CHUNKS, (route) =>
    bare(route.request().url())
      ? route.fulfill({ status: 502 })
      : route.continue()
  )
  await page.goto("/linije/109")
  await expectAlive(page)
})

test("a page whose scripts a newer build replaced is loaded again", async ({
  page,
}) => {
  let loads = 0
  page.on("request", (request) => {
    loads += request.isNavigationRequest() ? 1 : 0
  })
  await page.route(CHUNKS, (route) =>
    loads < 2 ? route.fulfill({ status: 404 }) : route.continue()
  )
  await page.goto("/linije/109", { waitUntil: "commit" })
  await expectAlive(page)
  expect(loads).toBe(2)
})

test("a script that stays missing leaves the page readable, without a reload loop", async ({
  page,
}) => {
  let loads = 0
  page.on("request", (request) => {
    loads += request.isNavigationRequest() ? 1 : 0
  })
  await page.route(CHUNKS, (route) => route.fulfill({ status: 404 }))
  await page.goto("/linije/109", { waitUntil: "commit" })
  await expect.poll(() => loads).toBe(2)
  await page.waitForTimeout(3000)
  expect(loads).toBe(2)
  await expectReadable(page)
})
