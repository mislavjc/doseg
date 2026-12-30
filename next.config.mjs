// Chat apps and social posts can glue invisible characters to the end of a
// shared link (doseg.hr/karta + U+2060 U+FFFC was the first one seen). As they
// appear in a request path: space, U+00A0, U+200B-200F, U+202A-202E,
// U+2060-206F, U+FEFF, U+FFFC.
const INVISIBLE =
  "(?:%20|%C2%A0|%E2%80%8[B-F]|%E2%80%A[A-E]|%E2%81%A[0-9A-F]|%EF%BB%BF|%EF%BF%BC)"

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  poweredByHeader: false,
  compress: true,
  allowedDevOrigins: ["doseg.test"],
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  experimental: {
    // Nine in ten visits land cold on a line page from search. The stylesheet
    // is 16K compressed; in the HTML it saves those visits a render-blocking
    // round trip (first paint about 0.35s sooner on slow 4G).
    inlineCss: true,
    serverComponentsHmrCache: false,
    // Route handlers that read the request or uncached data bail out of
    // prerendering by throwing, and their own try/catch logs that bail-out as
    // an error at build time. It is not one.
    hideLogsAfterAbort: true,
    // Per-icon resolution so the ~2000-export icon barrel doesn't pull its
    // whole module graph into dev compiles / the bundle.
    optimizePackageImports: [
      "@central-icons-react/square-outlined-radius-0-stroke-2",
    ],
  },
  // Next writes the lifetime of its own copy of a page into Cache-Control, for a
  // CDN. Safari takes stale-while-revalidate for itself and shows its old copy
  // first. Browsers have to ask each time; Next's copy lives by cacheLife all
  // the same. /karta and /bajs are rendered per request and stay no-store.
  headers() {
    return [
      {
        source: "/:page((?!api/|_next/|karta$|bajs$|adresa/|.*[.]).*)",
        headers: [{ key: "Cache-Control", value: "no-cache" }],
      },
    ]
  },
  redirects() {
    // The interactive map moved from / to /karta; shared map links carry
    // ?lat (origin) or ?dlat (destination) — send both to the new home.
    // Unlisted query params pass through to the destination automatically.
    return [
      // The lookarounds let a run match only from its start (or right after the
      // leading slash), so a long run in the middle of a path costs linear time.
      // Slashes before the run go too, or /karta/%20 would need a second redirect.
      {
        source: `/:path(.*?)((?:(?<=^/)|(?<!/|${INVISIBLE}))/*${INVISIBLE}(?:/|${INVISIBLE})*)`,
        destination: "/:path",
        permanent: true,
      },
      ...["ukrajinska-novi-zagreb-istok", "sarajev-ukrajinska"].map((slug) => ({
        source: `/stanice/${slug}`,
        destination: "/stanice/ukrajinska",
        permanent: true,
      })),
      // Until Dec 2026 /stanice/ukrajinska permanently redirected here. Browsers
      // that cached that 308 would loop on the bare address, hence the query.
      {
        source: "/stanice/ukrajinska-novi-zagreb-istok-2",
        destination: "/stanice/ukrajinska?v=2",
        permanent: true,
      },
      ...["remete-maksimir", "remete-maksimir-2"].map((slug) => ({
        source: `/stanice/${slug}`,
        destination: "/stanice/remete",
        permanent: true,
      })),
      // Renamed in ZET's November 2026 feed; same stops, same coordinates.
      ...["sesvete-izlaz", "sesvete-ukrcaj"].map((slug) => ({
        source: `/stanice/${slug}-sesvete`,
        destination: `/stanice/${slug}`,
        permanent: true,
      })),
      {
        source: "/",
        has: [{ type: "query", key: "lat" }],
        destination: "/karta",
        permanent: true,
      },
      {
        source: "/",
        has: [{ type: "query", key: "dlat" }],
        destination: "/karta",
        permanent: true,
      },
    ]
  },
  rewrites() {
    return [
      // iPhones and crawlers ask for these addresses without reading the page.
      ...["/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"].map(
        (source) => ({ source, destination: "/apple-icon.png" })
      ),
      {
        source: "/api/isochrone",
        destination: `${process.env.ISOCHRONE_URL || "http://localhost:3002"}/api/isochrone`,
      },
      {
        source: "/api/rt/:path*",
        destination: `${process.env.ISOCHRONE_URL || "http://localhost:3002"}/api/rt/:path*`,
      },
    ]
  },
}

export default nextConfig
