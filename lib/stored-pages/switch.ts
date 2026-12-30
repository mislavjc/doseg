/** Remote off switch for stored pages, set in docs/stored-pages.md's way. Read
 *  per request, so it works without a new build. */
export function storedPagesOn(): boolean {
  return process.env.STORED_PAGES !== "off"
}
