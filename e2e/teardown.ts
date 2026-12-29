import { UPSTREAM_URL } from "./env"

/** Fail the run if anything asked the fixture upstream for a response it has
 * not recorded (the suite is only hermetic while none do), or if the Next server
 * logged a rendering error behind a page that looked fine. */
export default async function teardown() {
  const res = await fetch(`${UPSTREAM_URL}/__problems`)
  const problems: unknown = await res.json()
  if (Array.isArray(problems) && problems.length > 0) {
    throw new Error(
      `Problems on the server (for requests not recorded, run \`bun run e2e:record-missing\`):\n${problems.join("\n")}`
    )
  }
}
