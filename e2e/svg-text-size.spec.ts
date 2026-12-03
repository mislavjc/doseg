import type { Page } from "@playwright/test"

import { expect, test } from "./test"

/** Opens every collapsed section. Each click flips its button to "Sakrij…",
 * so the next "Prikaži…" is always the first one left. */
async function expandAll(page: Page): Promise<void> {
  const button = page.getByRole("button", { name: /^Prikaži/u }).first()
  if ((await button.count()) === 0) {
    return
  }
  await button.click()
  await expandAll(page)
}

for (const width of [390, 1440]) {
  test(`/statistika/podaci: SVG chart text renders at 12 or 16px at ${width}`, async ({
    page,
    problems,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto("/statistika/podaci")
    await expandAll(page)
    await expect(page.locator("svg text").first()).toBeVisible()
    const offenders = await page
      .locator("svg text")
      .evaluateAll((nodes: Array<SVGTextElement>) =>
        nodes.flatMap((node) => {
          if (node.getClientRects().length === 0) {
            return []
          }
          const ctm = node.getScreenCTM()
          const scale = ctm ? Math.hypot(ctm.a, ctm.b) : 1
          const px =
            Math.round(
              Number.parseFloat(getComputedStyle(node).fontSize) * scale * 100
            ) / 100
          return px === 12 || px === 16
            ? []
            : [
                `${node.ownerSVGElement?.getAttribute("aria-label")}: "${node.textContent}" ${px}px`,
              ]
        })
      )
    expect(offenders).toEqual([])
    expect(problems).toEqual([])
  })
}
