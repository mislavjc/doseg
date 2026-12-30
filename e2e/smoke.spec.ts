import { expect, test } from "./test"

// One or more pages per route family. Line pages cover a tram, a day bus and a
// night bus; stop and kvart pages a central and an outlying example.
const PAGES = [
  "/",
  "/karta",
  "/karta?lat=45.81310&lon=15.97750&t=08:00&m=30",
  "/statistika",
  "/statistika/podaci",
  "/linije",
  "/linije/1",
  "/linije/6",
  "/linije/109",
  "/linije/31",
  "/stanice",
  "/stanice/trg-bana-j-jelacica",
  "/stanice/jalsevec",
  "/kvartovi",
  "/kvartovi/donji-grad",
  "/kvartovi/trnje",
  "/promjene",
  "/bajs",
  "/karta-tramvaja",
  "/adresa/ilica-5",
  "/o-projektu",
]

const IMAGES = [
  "/api/og?naslovnica",
  "/api/og?linija=1",
  "/api/og?stanica=jalsevec",
  "/api/og?lat=45.81310&lon=15.97750",
  "/statistika/opengraph-image.jpg",
]

for (const path of PAGES) {
  test(`${path} loads cleanly`, async ({ page, problems }) => {
    const response = await page.goto(path)
    expect(response?.status()).toBe(200)
    await expect(page.locator("main, h1").first()).toBeVisible()
    // Hydration, deferred fetches and map boot all log their failures late.
    await page.waitForLoadState("networkidle")
    expect(problems).toEqual([])
  })
}

// Safari shows its old copy first when stale-while-revalidate allows it, and
// no-store would keep a page out of the back/forward cache.
for (const path of [
  "/",
  "/linije",
  "/linije/109",
  "/stanice/jalsevec",
  "/kvartovi/trnje",
  "/promjene",
]) {
  test(`${path} is asked for again on every visit`, async ({ request }) => {
    const first = await request.get(path)
    const { etag, ...headers } = first.headers()
    expect(headers["cache-control"]).toBe("no-cache")
    expect(headers["x-nextjs-cache"]).toBe("HIT")
    const again = await request.get(path, {
      headers: { "if-none-match": etag },
    })
    expect(again.status()).toBe(304)
    expect(again.headers()["cache-control"]).toBe("no-cache")
  })
}

test("scripts stay cached for a year, search lists for minutes", async ({
  request,
}) => {
  const html = await (await request.get("/linije")).text()
  const [script] = /\/_next\/static\/[^"\\]+\.js/u.exec(html) ?? [""]
  for (const [path, value] of [
    [script, "public, max-age=31536000, immutable"],
    ["/api/search-index", "public, max-age=300"],
    ["/api/line-stops", "public, max-age=300"],
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- three small requests
    const response = await request.get(path)
    expect(response.headers()["cache-control"]).toBe(value)
  }
})

for (const path of IMAGES) {
  test(`${path} renders an image`, async ({ request }) => {
    const response = await request.get(path)
    expect(response.status()).toBe(200)
    expect(response.headers()["content-type"]).toMatch(/^image\//u)
    expect((await response.body()).length).toBeGreaterThan(10_000)
  })
}

for (const [path, type] of [
  ["/favicon.ico", "image/x-icon"],
  ["/apple-touch-icon.png", "image/png"],
  ["/apple-touch-icon-precomposed.png", "image/png"],
] as const) {
  test(`${path} is an icon`, async ({ request }) => {
    const response = await request.get(path, { maxRedirects: 0 })
    expect(response.status()).toBe(200)
    expect(response.headers()["content-type"]).toBe(type)
  })
}

for (const slug of ["sesvete-izlaz", "sesvete-ukrcaj"]) {
  test(`renamed stop ${slug}-sesvete redirects to its page`, async ({
    request,
  }) => {
    const response = await request.get(`/stanice/${slug}-sesvete`, {
      maxRedirects: 0,
    })
    expect(response.status()).toBe(308)
    expect(response.headers().location).toBe(`/stanice/${slug}`)
  })
}

test("/?lat= redirects to /karta", async ({ request }) => {
  const response = await request.get("/?lat=45.8131&lon=15.9775", {
    maxRedirects: 0,
  })
  expect(response.status()).toBe(308)
  expect(response.headers().location).toMatch(/^\/karta\?lat=45\.8131/u)
})

// Encoded, as browsers send them: U+2060 U+FFFC is what a shared link carried.
for (const [path, location] of [
  ["/karta%E2%81%A0%EF%BF%BC", "/karta"],
  [
    "/karta%E2%81%A0%EF%BF%BC?lat=45.8131&lon=15.9775",
    "/karta?lat=45.8131&lon=15.9775",
  ],
  ["/linije/109%20", "/linije/109"],
  ["/%E2%80%8B", "/"],
  ["/evil.com%E2%81%A0", "/evil.com"],
] as const) {
  test(`${path} redirects once to ${location}`, async ({ request }) => {
    const response = await request.get(path, { maxRedirects: 0 })
    expect(response.status()).toBe(308)
    expect(response.headers().location).toBe(location)
    const final = await request.get(location, { maxRedirects: 0 })
    expect(final.status()).toBe(location === "/evil.com" ? 404 : 200)
  })
}
