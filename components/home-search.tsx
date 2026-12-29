"use client"

import { Autocomplete } from "@base-ui/react/autocomplete"
import { IconArrowRight } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconArrowRight"
import { IconMagnifyingGlass } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconMagnifyingGlass"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useRef, useState } from "react"

import type { AdresaHit } from "@/lib/adrese-search"
import type { SearchIndexPayload } from "@/app/api/search-index/route"
import { UnlessSuspended } from "@/app/linije/unless-suspended"
import { LineBadge } from "@/app/statistika/editorial/blocks"
import { PlatformLabel } from "@/components/platform-label"
import { responseJson } from "@/lib/json"
import { matchesWords, searchKey, searchWords } from "@/lib/normalize"
import { STOP_ALIASES } from "@/lib/stop-aliases"
import type { Suspension } from "@/lib/suspension-rules"
import { useEarlyInput } from "@/lib/use-early-input"

/**
 * Homepage search over lines + stops (Paper "Home v1.1 — Imenik") plus
 * geocoded addresses. The line/stop index is lazy-fetched on first focus
 * (~1200 stop names — too heavy to inline) and normalized once on arrival,
 * so per-keystroke matching is plain string work over precomputed
 * words. Address rows come from the baked DGU index (/api/adrese,
 * throttled by the in-flight request) and are appended under the local hits. EVERY row is a plain
 * link — stops and lines to their pages, addresses to /adresa/[slug] — so
 * the input has exactly one verb. Filtering stays ours (mode="none"); Base
 * UI supplies the combobox keyboard model — arrow-key highlight, Enter
 * (auto-highlighted top result), Escape, dismissal, ARIA.
 */

type Result = {
  /** Destination page — also the row's stable identity for list diffing. */
  href: string
  /** Line number for the blue badge; null renders the outline chip. */
  broj: string | null
  label: string
  meta: string | null
  /** Outline-chip text; defaults to "stanica" for stop rows. */
  chip?: string
  direction?: string
  suspensions?: Array<Suspension>
}

interface Name {
  norm: string
  words: Array<string>
}

const indexName = (s: string): Name => ({
  norm: searchKey(s),
  words: searchWords(s),
})

type IndexedStop = SearchIndexPayload["stops"][number] & { search: Name }

type SearchIndex = {
  lines: Array<
    Pick<Result, "suspensions"> & {
      broj: string
      label: string
      terminals: Array<Name>
    }
  >
  kvartovi: Array<{ slug: string; name: string; search: Name }>
  stops: Array<IndexedStop>
  aliases: Array<{ alias: string; stop: IndexedStop }>
}

function buildIndex(payload: SearchIndexPayload): SearchIndex {
  const stops = payload.stops.map((s) => ({
    ...s,
    search: indexName(s.name),
  }))
  return {
    lines: payload.lines.map((l) => ({
      broj: l.broj,
      label: `${l.terminals[0]} - ${l.terminals[1]}`,
      terminals: l.terminals.map((t) => indexName(t)),
      suspensions: l.suspensions,
    })),
    kvartovi: (payload.kvartovi ?? []).map(({ slug, name }) => ({
      slug,
      name,
      search: indexName(name),
    })),
    stops,
    aliases: STOP_ALIASES.flatMap((a) => {
      const stop = stops.find((s) => s.slug === a.slug)
      return stop ? [{ alias: a.alias, stop }] : []
    }),
  }
}

const MAX_RESULTS = 12
/** Line rows shown alongside stop matches on a text (non-digit) query. */
const LINE_SLOTS = 3
const KVART_SLOTS = 2
/** Address rows appended under the local hits. */
const ADDR_SLOTS = 4
const ADDR_MIN_CHARS = 3

const lineResult = (l: SearchIndex["lines"][number]): Result => ({
  href: `/linije/${l.broj}`,
  broj: l.broj,
  label: l.label,
  meta: null,
  suspensions: l.suspensions,
})

const stopResult = (s: IndexedStop): Result => ({
  href: `/stanice/${s.slug}`,
  broj: null,
  label: s.name,
  meta: s.kvart,
  direction: s.direction,
})

function search(index: SearchIndex, rawQuery: string): Array<Result> {
  const q = searchKey(rawQuery.trim())
  if (!q) {
    return []
  }

  if (/^\d+$/u.test(q)) {
    // Digits — a line number lookup, exact broj first.
    return index.lines
      .filter((l) => l.broj.startsWith(q))
      .toSorted(
        (a, b) =>
          a.broj.length - b.broj.length || Number(a.broj) - Number(b.broj)
      )
      .slice(0, MAX_RESULTS)
      .map((l) => lineResult(l))
  }

  // Text — alias targets first (e.g. "kvatrić" means Kvaternikov trg), then
  // stop names (startsWith beats the rest), kvartovi, then line terminals.
  const words = searchWords(q)
  const matches = (name: Name) =>
    name.norm.includes(q) ||
    (words.length > 0 && matchesWords(name.words, words))
  const aliasHits =
    q.length >= 3
      ? index.aliases
          .filter((a) => a.alias.startsWith(q))
          .map((a) => stopResult(a.stop))
      : []

  const starts: Array<Result> = []
  const contains: Array<Result> = []
  for (const s of index.stops) {
    if (s.search.norm.startsWith(q)) {
      starts.push(stopResult(s))
      if (starts.length >= MAX_RESULTS) {
        break
      }
    } else if (contains.length < MAX_RESULTS && matches(s.search)) {
      contains.push(stopResult(s))
    }
  }

  const lineHits: Array<Result> = []
  for (const l of index.lines) {
    if (lineHits.length >= LINE_SLOTS) {
      break
    }
    if (l.terminals.some((t) => matches(t))) {
      lineHits.push(lineResult(l))
    }
  }

  const kvartHits = index.kvartovi
    .filter((k) => matches(k.search))
    .slice(0, KVART_SLOTS)
    .map(({ slug, name }) => ({
      href: `/kvartovi/${slug}`,
      broj: null,
      label: name,
      meta: null,
      chip: "kvart",
    }))

  const stopHits = [...aliasHits, ...starts, ...contains].filter(
    (r, i, arr) => arr.findIndex((x) => x.href === r.href) === i
  )
  const room = MAX_RESULTS - lineHits.length - kvartHits.length
  return [...stopHits.slice(0, room), ...kvartHits, ...lineHits]
}

// ── Address lookup (baked DGU index, /api/adrese) ─────────────────────────────

/** Null when the lookup itself failed, which is not the same as no matches. */
async function geocode(query: string): Promise<Array<Result> | null> {
  try {
    const res = await fetch(`/api/adrese?${new URLSearchParams({ q: query })}`)
    if (!res.ok) {
      return null
    }
    const data = await responseJson<{ hits?: Array<AdresaHit> }>(res)
    return (data.hits ?? []).slice(0, ADDR_SLOTS).map((h) => ({
      href: `/adresa/${h.slug}`,
      broj: null,
      label: h.label,
      meta: h.kvart,
      chip: h.kind,
    }))
  } catch {
    return null
  }
}

type Notice = "failed" | "none"

const NOTICE: Record<Notice, string> = {
  failed: "Pretraga se nije učitala. Provjeri vezu pa pokušaj ponovno.",
  none: "Nema takve adrese, linije ni stanice.",
}

/** Sits where the suggestions would, so it moves nothing on the page. */
function SearchNotice({ notice }: { notice: Notice | null }) {
  return (
    <div role="status" className="relative">
      {notice && (
        <p className="absolute inset-x-0 top-0 z-40 border-2 border-t-0 border-ink bg-white px-4 py-3 font-heros text-body text-ink-2">
          {NOTICE[notice]}
        </p>
      )}
    </div>
  )
}

/** On a phone the keyboard takes the lower half of the screen; the field moves
 * to the top so the suggestions open in the half that stays visible. */
function makeRoomForResults(input: HTMLInputElement) {
  if (window.matchMedia("(max-width: 639px)").matches) {
    input.parentElement?.scrollIntoView({ block: "start" })
  }
}

/** The line/stop index, fetched on demand. */
function useSearchIndex() {
  // Memoized in-flight fetch: keystrokes that land mid-load await the same
  // promise. A failed fetch resolves null and forgets itself, so the next
  // keystroke or submit tries again.
  const indexPromiseRef = useRef<Promise<SearchIndex | null> | null>(null)
  const indexRef = useRef<SearchIndex | null>(null)

  const loadIndex = () => {
    indexPromiseRef.current ??= fetch("/api/search-index")
      .then((res) => (res.ok ? responseJson<SearchIndexPayload>(res) : null))
      .then((data) => (indexRef.current = data && buildIndex(data)))
      .catch(() => null)
      .then((index) => {
        if (!index) {
          indexPromiseRef.current = null
        }
        return index
      })
    return indexPromiseRef.current
  }

  return { indexRef, loadIndex }
}

/** Keeps the previous array when the keys are unchanged so extra keystrokes
 * that don't narrow the list skip the popup re-render entirely. */
function keepIfSame(prev: Array<Result>, next: Array<Result>): Array<Result> {
  return prev.length === next.length &&
    prev.every((r, i) => r.href === next[i].href)
    ? prev
    : next
}

/** All search state + sources behind one hook so the component stays JSX. */
function useHomeSearch() {
  const { indexRef, loadIndex } = useSearchIndex()
  const [results, setResults] = useState<Array<Result>>([])
  const [notice, setNotice] = useState<Notice | null>(null)
  // Split sources so async address hits merge under whatever the local index
  // produced for the SAME query (queryRef guards staleness on both paths).
  const queryRef = useRef("")
  const localRef = useRef<Array<Result>>([])
  const addrRef = useRef<Array<Result>>([])
  // In-flight throttle instead of a timer debounce: the first eligible
  // keystroke fetches immediately (suggestion arrives one RTT later, not
  // debounce + RTT); keystrokes during the request coalesce into addrQueued
  // and fire once the response lands, so the request rate self-limits to the
  // network's own pace.
  const addrInFlight = useRef(false)
  const addrQueued = useRef<string | null>(null)

  const applyResults = () => {
    const next = [...localRef.current, ...addrRef.current]
    setResults((prev) => keepIfSame(prev, next))
  }

  /** Says "no matches" only once every source has answered. */
  const noteIfEmpty = () => {
    if (
      queryRef.current.trim() &&
      indexRef.current &&
      !addrInFlight.current &&
      localRef.current.length + addrRef.current.length === 0
    ) {
      setNotice((prev) => prev ?? "none")
    }
  }

  const fetchAddrs = (q: string) => {
    addrInFlight.current = true
    void geocode(q).then((addrs) => {
      addrInFlight.current = false
      if (queryRef.current.trim() === q) {
        addrRef.current = addrs ?? []
        applyResults()
        if (!addrs) {
          setNotice("failed")
        }
      }
      const queued = addrQueued.current
      addrQueued.current = null
      if (queued && queued !== q) {
        fetchAddrs(queued)
      }
      noteIfEmpty()
    })
  }

  const runSearch = (value: string) => {
    const q = value.trim()
    if (queryRef.current.trim() !== q) {
      addrRef.current = []
    }
    queryRef.current = value
    setNotice(null)
    const applyLocal = (idx: SearchIndex) => {
      if (queryRef.current !== value) {
        return
      }
      localRef.current = search(idx, value)
      applyResults()
    }
    const index = indexRef.current
    if (index) {
      applyLocal(index)
    }
    // Index still loading: callbacks on the shared promise run in registration
    // order, so the latest keystroke's results land last.
    else {
      applyResults()
      void loadIndex().then((idx) => {
        if (idx) {
          applyLocal(idx)
          noteIfEmpty()
        } else if (queryRef.current === value && q) {
          setNotice("failed")
        }
      })
    }

    // Addresses: text-ish queries only (digits are line lookups).
    if (/^\d+$/u.test(q) || q.length < ADDR_MIN_CHARS) {
      addrQueued.current = null
      noteIfEmpty()
      return
    }
    if (addrInFlight.current) {
      addrQueued.current = q
    } else {
      fetchAddrs(q)
    }
  }

  return {
    results,
    notice: results.length > 0 ? null : notice,
    runSearch,
    retry: () => runSearch(queryRef.current),
    loadIndex,
  }
}

/** One suggestion row — always a plain link (stop/line page or /adresa). */
function renderResult(r: Result) {
  return (
    <Autocomplete.Item
      key={r.href}
      value={r}
      // prefetch=false: hrefs churn on every keystroke; viewport-prefetching
      // each intermediate result list would spam the network while typing.
      render={<Link href={r.href} prefetch={false} />}
      className="flex w-full items-center gap-3.5 px-4 py-2.5 text-left transition-colors data-[highlighted]:bg-surface"
    >
      {r.broj ? (
        <LineBadge broj={r.broj} />
      ) : (
        <span className="flex min-h-6 shrink-0 items-center border border-hairline-strong px-1.5 font-mono text-label text-ink-2">
          {r.chip ?? "stanica"}
        </span>
      )}
      {r.direction ? (
        <PlatformLabel name={r.label} direction={r.direction} kvart={r.meta} />
      ) : (
        <span className="flex min-w-0 grow flex-wrap items-baseline justify-between gap-x-3">
          <span className="font-heros text-body text-ink">{r.label}</span>
          {(r.meta ?? r.broj) !== null && (
            <span className="font-mono text-label text-ink-faint">
              <UnlessSuspended suspensions={r.suspensions ?? []}>
                {r.meta}
              </UnlessSuspended>
            </span>
          )}
        </span>
      )}
    </Autocomplete.Item>
  )
}

/** The field's text, including any typed before the page finished loading. */
function useSearchText(runSearch: (value: string) => void) {
  const [value, setValue] = useState("")
  // Base UI opens the list on a keystroke it saw; early text had none.
  const [open, setOpen] = useState(false)
  const type = (next: string) => {
    setValue(next)
    runSearch(next)
  }
  const inputRef = useRef<HTMLInputElement>(null)
  useEarlyInput(inputRef, (early) => {
    if (early) {
      type(early)
      setOpen(true)
    }
  })
  return { inputRef, value, type, open, setOpen }
}

function Suggestions() {
  return (
    <Autocomplete.Portal>
      <Autocomplete.Positioner className="z-50 w-(--anchor-width) data-[empty]:hidden">
        {/* The flush border merge assumes the popup sits below the input;
              when collision avoidance flips it above, swap the trimmed edge. */}
        <Autocomplete.Popup className="max-h-(--available-height) overflow-y-auto border-2 border-t-0 border-ink bg-white data-[side=top]:border-t-2 data-[side=top]:border-b-0">
          <Autocomplete.List>{renderResult}</Autocomplete.List>
        </Autocomplete.Popup>
      </Autocomplete.Positioner>
    </Autocomplete.Portal>
  )
}

export function HomeSearch() {
  const router = useRouter()
  const { results, notice, runSearch, retry, loadIndex } = useHomeSearch()
  const { inputRef, value, type, open, setOpen } = useSearchText(runSearch)
  // Base UI auto-highlights on keystrokes only; address rows that arrive
  // async (geocode fetch) can leave the list with NO highlight, making
  // Enter a no-op. Track the highlight so Enter can fall back to the top row.
  const highlightedRef = useRef<Result | undefined>(undefined)

  /** Top-result action shared by the traži button and the Enter fallback. */
  const goTop = () => {
    if (results.length === 0) {
      if (notice === "failed") {
        retry()
      }
      return false
    }
    router.push(results[0].href)
    return true
  }

  return (
    <Autocomplete.Root
      items={results}
      mode="none"
      autoHighlight
      value={value}
      onValueChange={type}
      open={open}
      onOpenChange={setOpen}
      onItemHighlighted={(item) => {
        highlightedRef.current = item
      }}
    >
      {/* Warm the index on approach (hover/touch) so it's usually resolved
          before the first keystroke; onFocus covers keyboard-only users. */}
      <Autocomplete.InputGroup
        onPointerEnter={() => void loadIndex()}
        onTouchStart={() => void loadIndex()}
        className="flex min-h-14 w-full scroll-mt-4 items-center gap-3.5 border-2 border-ink bg-white pl-4"
      >
        <IconMagnifyingGlass
          size={16}
          className="shrink-0 text-ink"
          aria-hidden
        />
        <Autocomplete.Input
          ref={inputRef}
          type="search"
          onFocus={(e) => {
            void loadIndex()
            makeRoomForResults(e.currentTarget)
          }}
          onKeyDown={(e) => {
            if (
              e.key !== "Enter" ||
              (highlightedRef.current &&
                results.includes(highlightedRef.current))
            ) {
              return
            }
            e.preventBaseUIHandler()
            e.preventDefault()
            goTop()
          }}
          placeholder="Upiši adresu, liniju ili stanicu, npr. Savska cesta 25 ili 107"
          aria-label="Pretraži adrese, linije i stanice"
          className="w-full min-w-0 self-stretch bg-transparent font-heros text-body text-ink outline-none placeholder:text-ink-muted [&::-webkit-search-cancel-button]:hidden"
        />
        {/* Paper "Traži gumb · varijanta d": flush blue square, arrow only.
            Enter already activates the auto-highlighted result; the button
            mirrors that for mouse users (top result), else refocuses input. */}
        <button
          type="button"
          aria-label="Traži"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            if (goTop()) {
              return
            }
            e.currentTarget.closest("div")?.querySelector("input")?.focus()
          }}
          className="flex w-14 shrink-0 items-center justify-center self-stretch bg-zg-blue text-white transition duration-150 hover:bg-navy active:scale-[0.97]"
        >
          <IconArrowRight size={16} aria-hidden />
        </button>
      </Autocomplete.InputGroup>
      <SearchNotice notice={notice} />
      <Suggestions />
    </Autocomplete.Root>
  )
}
