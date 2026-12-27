import { NextResponse } from "next/server"

import { searchAdrese } from "@/lib/adrese-search"

/** Address suggestions for the homepage search (lib/adrese-search.ts). */
export function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const hits = searchAdrese(searchParams.get("q") ?? "")
  return NextResponse.json(
    { hits },
    // The index changes only on a re-bake; cache hard at the edge, briefly in
    // the browser (repeat keystrokes hit it constantly while typing).
    { headers: { "Cache-Control": "public, max-age=3600, s-maxage=604800" } }
  )
}
