import { gzipSync } from "node:zlib"

import type { APIRequestContext } from "@playwright/test"

import { expect, test } from "./test"

// What a phone downloads to open a line page from search. Read from the served
// HTML instead of a browser's network log, so prefetching and timing cannot
// move the numbers. Dec 2026: 182 KB of script, 47 KB of images.
const PAGE = "/linije/109"
const MAX_SCRIPT_GZIP = 200_000
const MAX_IMAGE_BYTES = 60_000

function attribute(tag: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]+)"`, "iu").exec(tag)?.[1]
}

async function bytes(
  request: APIRequestContext,
  urls: Array<string | undefined>,
  size: (body: Buffer) => number
): Promise<number> {
  const unique = [...new Set(urls)].filter((url) => url?.startsWith("/"))
  expect(unique.length).toBeGreaterThan(0)
  const sizes = await Promise.all(
    unique.map(async (url) => {
      const response = await request.get(url ?? "")
      expect(response.status()).toBe(200)
      return size(await response.body())
    })
  )
  return sizes.reduce((sum, n) => sum + n, 0)
}

test(`${PAGE} stays light on a phone`, async ({ request }) => {
  const html = await (await request.get(PAGE)).text()
  const tags = (name: string) =>
    html.match(new RegExp(`<${name}\\s[^>]*>`, "giu")) ?? []

  const scripts = tags("script")
    .filter((tag) => !/\snomodule/iu.test(tag))
    .map((tag) => attribute(tag, "src"))
  const images = [
    ...tags("source")
      .filter((tag) => attribute(tag, "media")?.startsWith("(max-width"))
      .map((tag) => attribute(tag, "srcSet")),
    ...tags("img")
      .filter((tag) => attribute(tag, "loading") !== "lazy")
      .map((tag) => attribute(tag, "src")?.replaceAll("&amp;", "&")),
  ]

  expect(
    await bytes(request, scripts, (body) => gzipSync(body).length)
  ).toBeLessThan(MAX_SCRIPT_GZIP)
  expect(await bytes(request, images, (body) => body.length)).toBeLessThan(
    MAX_IMAGE_BYTES
  )
  // experimental.inlineCss: a stylesheet link here is a blocked first paint.
  expect(tags("link").filter((tag) => /rel="stylesheet"/iu.test(tag))).toEqual(
    []
  )
})
