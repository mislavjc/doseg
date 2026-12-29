import type { Page, Route } from "@playwright/test"

import { expect, test, timetableMorning } from "./test"

// The inline script of app/linije/early in a real browser, under the
// production CSP: app/linije/early/script.test.tsx covers every line and date.
const TIME = /^\d\d:\d\d[S*]*$/u

test.use({
  viewport: { width: 390, height: 844 },
  timezoneId: "America/New_York",
})

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(timetableMorning())
})

/** Holds the page's scripts back until the returned function is called. */
async function holdScripts(page: Page) {
  const held: Array<Route> = []
  let released = false
  await page.route("**/_next/static/**/*.js", async (route) => {
    if (released) {
      await route.fallback()
    } else {
      held.push(route)
    }
  })
  return async () => {
    released = true
    await Promise.all(held.map((route) => route.fallback()))
  }
}

const markup = (html: string) => html.replaceAll("<!-- -->", "")

for (const { name, query, remembered, shows } of [
  { name: "the terminals", query: "", shows: "s terminala Dugave" },
  {
    name: "a remembered stop",
    query: "",
    remembered: "selska",
    shows: "Selska",
  },
  {
    name: "a shared stop",
    query: "?stanica=sopot",
    remembered: "selska",
    shows: "Sopot",
  },
]) {
  test(`departures from ${name} show before the scripts load and stay put`, async ({
    page,
    problems,
  }) => {
    if (remembered) {
      await page.addInitScript((slug) => {
        localStorage.setItem("doseg:stanica:109", slug)
      }, remembered)
    }
    const release = await holdScripts(page)
    await page.goto(`/linije/109${query}`, { waitUntil: "commit" })
    const top = page.locator("section").first()
    const early = top.locator("div.peer")
    await expect(early.getByText(TIME).first()).toBeVisible()
    await expect(early.getByText(shows, { exact: true })).toBeVisible()
    await expect(top.getByText("--:--").filter({ visible: true })).toHaveCount(
      0
    )
    const written = await early.innerHTML()
    const box = await early.boundingBox()

    await release()
    await expect(early).toHaveCount(0)
    const live = top.locator(String.raw`.peer-not-empty\:hidden`)
    expect(markup(await live.innerHTML())).toBe(markup(written))
    expect(await live.boundingBox()).toEqual(box)
    expect(problems).toEqual([])
  })
}

test("copy that contradicts ZET is hidden before the scripts load", async ({
  page,
  problems,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-28T08:00:00+01:00"))
  const release = await holdScripts(page)
  await page.goto("/linije/128", { waitUntil: "commit" })
  const copy = [
    page.getByText(/^U špici polazi svakih/u),
    page.getByText("prvi i zadnji polazak"),
    page.getByText("Koliko često vozi linija 128?"),
  ]
  await expect(page.getByText("Gdje presjedam na tramvaj?")).toBeVisible()
  await expect(
    page.locator("div.peer").getByText("128A · s terminala Prevoj")
  ).toBeVisible()
  for (const text of copy) {
    // oxlint-disable-next-line no-await-in-loop -- one page, one check at a time
    await expect(text).toBeHidden()
  }
  await release()
  await expect(page.locator("div.peer")).toHaveCount(0)
  for (const text of copy) {
    // oxlint-disable-next-line no-await-in-loop -- one page, one check at a time
    await expect(text).toBeHidden()
  }
  expect(problems).toEqual([])
})
