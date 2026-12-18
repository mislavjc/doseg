import { expect, test } from "./test"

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
      await page.getByRole("button", { name: "Traži", exact: true }).click()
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
