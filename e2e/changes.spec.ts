import { VISUAL_URL } from "./env"
import { expect, test } from "./test"

// /promjene on the pinned list (e2e/fixtures/data/changes.json), on E2E_NOW.
test.use({ baseURL: VISUAL_URL })

test("one line's changes: typing its number keeps only those", async ({
  page,
  problems,
}) => {
  await page.goto("/promjene")
  const now = page.getByRole("region", { name: "vrijedi danas" })
  const next = page.getByRole("region", { name: "slijedi" })
  await expect(now.locator("details")).toHaveCount(5)
  await page.getByLabel("Broj linije").fill("tramvaj 6")
  await expect(page.getByRole("status")).toHaveText(
    "Liniju 6 danas mijenja jedna izmjena, a slijede još dvije."
  )
  await expect(now.locator("details")).toHaveCount(1)
  await expect(next.getByRole("listitem")).toHaveCount(2)
  await expect(
    page.getByRole("link", { name: "vozni red linije 6" })
  ).toHaveAttribute("href", "/linije/6")
  await page.getByLabel("Broj linije").fill("999")
  await expect(page.getByRole("status")).toHaveText(
    "Na popisu ZET-ovih linija nema linije 999."
  )
  await page.getByRole("button", { name: "poništi" }).click()
  await expect(now.locator("details")).toHaveCount(5)
  expect(problems).toEqual([])
})

test("a change opens in place and closes again", async ({ page }) => {
  await page.goto("/promjene")
  const change = page.locator("details", { hasText: "128A" }).first()
  await change.locator("summary").click()
  await expect(change.getByText("Bijenik - crkva").first()).toBeVisible()
  await expect(
    change.getByRole("link", { name: "ZET-ov PDF za 128A" })
  ).toBeVisible()
  await change.getByRole("button", { name: "zatvori" }).click()
  await expect(change).not.toHaveAttribute("open")
  await expect(change.locator("summary")).toBeFocused()
})

test("without a recent check the page stops speaking of today", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-26T12:00:00+01:00"))
  await page.goto("/promjene")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "ZET izmjene u prometu, 26. studenoga."
  )
  await page.clock.setFixedTime(new Date("2026-11-27T12:00:00+01:00"))
  await page.reload()
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "ZET izmjene u prometu."
  )
  await expect(
    page.getByText("zadnji smo put provjerili 24. studenoga")
  ).toBeVisible()
  await expect(page.getByRole("link", { name: "provjeri" })).toBeVisible()
})

test.describe("HTML from another day", () => {
  const today = /vrijedi danas/u

  for (const [when, instant, shown] of [
    ["on its own day", "2026-11-24T23:59:00+01:00", true],
    ["after midnight", "2026-11-25T00:01:00+01:00", false],
  ] as const) {
    test(`before scripts run, ${when}`, async ({ page }) => {
      await page.clock.setFixedTime(new Date(instant))
      const { promise: held, resolve: release } = Promise.withResolvers<void>()
      await page.route("**/_next/static/**/*.js*", async (route) => {
        await held
        await route.fallback()
      })
      await page.goto("/promjene", { waitUntil: "commit" })
      const title = page.locator("h1")
      const list = page.getByRole("region", { name: today })
      await expect(
        page.getByRole("region", { name: "trajne promjene" })
      ).toBeVisible()
      await expect(title).toBeVisible({ visible: shown })
      await expect(list).toBeVisible({ visible: shown })
      release()
      await expect(title).toBeVisible()
      await expect(title).toHaveText(
        `ZET izmjene u prometu, ${shown ? 24 : 25}. studenoga.`
      )
      await expect(list).toBeVisible()
    })
  }
})

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false })

  test("changes and the archive since 2017 are all there", async ({ page }) => {
    await page.goto("/promjene")
    const change = page.locator("details", { hasText: "128A" }).first()
    await change.locator("summary").click()
    await expect(change.getByRole("link", { name: /^zet\.hr/u })).toBeVisible()
    await page.getByText("sve trajne promjene od 2017.").click()
    await expect(page.getByRole("heading", { name: "2017." })).toBeVisible()
  })
})
