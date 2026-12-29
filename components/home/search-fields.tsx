"use client"

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { IconArrowBottomTop } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconArrowBottomTop"
import { IconCrossLarge } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconCrossLarge"
import { IconLocation } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconLocation"

import { parseJson } from "@/lib/json"
import { GEOCODE_KIND_META } from "@/lib/poi"
import { useAddressSearch } from "@/lib/use-address-search"
import type { GeocodeSuggestion } from "@/lib/use-address-search"
import { useEarlyInput } from "@/lib/use-early-input"
import { EarlyAddress, TAKEN_OVER } from "./early-address"
import type { LatLon } from "./reach-state"
import {
  DestSquare,
  DropdownPanel,
  DropdownRow,
  DropdownSection,
  OriginRing,
} from "./ui"

/**
 * Anchored search fields (spec §2 + Paper "Autocomplete · desktop"): the
 * origin row never moves; once an origin exists the destination row expands
 * in place below it — and both rows are live autocompletes. Picking in the
 * destination row routes, picking in the origin row re-origins.
 */

type Recent = { label: string; lat: number; lon: number }

const RECENTS_KEY = "doseg-recent-origins"

function isRecent(v: unknown): v is Recent {
  return (
    typeof v === "object" &&
    v !== null &&
    "label" in v &&
    typeof v.label === "string" &&
    "lat" in v &&
    typeof v.lat === "number" &&
    "lon" in v &&
    typeof v.lon === "number"
  )
}

function loadRecents(): Array<Recent> {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(RECENTS_KEY) ?? "[]"
    )
    return Array.isArray(parsed) ? parsed.filter((v) => isRecent(v)) : []
  } catch {
    return []
  }
}

function useRecents() {
  const [recents, setRecents] = useState<Array<Recent>>(() =>
    typeof window === "undefined" ? [] : loadRecents()
  )
  const add = useCallback((r: Recent) => {
    const next = [r, ...loadRecents().filter((x) => x.label !== r.label)].slice(
      0,
      4
    )
    setRecents(next)
    try {
      localStorage.setItem(RECENTS_KEY, JSON.stringify(next))
    } catch {
      // Storage is blocked or full: the list lasts until the page closes.
    }
  }, [])
  return { recents, add }
}

/** Split "Ilica 242, Črnomerec, Zagreb" into title + context line. */
function splitName(name: string) {
  const [title, ...rest] = name.split(",")
  const sub = rest.join(",").trim()
  return { title: title.trim(), sub: sub || null }
}

function MyLocationIcon({ mode }: { mode?: "raw" }) {
  return <IconLocation size={17} mode={mode} className="text-zg-blue" />
}

function ResultRow({
  s,
  active,
  onPick,
}: {
  s: GeocodeSuggestion
  active: boolean
  onPick: (p: LatLon, label: string) => void
}) {
  const { title, sub } = splitName(s.display_name)
  const meta = GEOCODE_KIND_META.get(s.kind ?? "place")
  return (
    <DropdownRow
      icon={
        <span className={`size-[9px] rounded-full ${meta?.dotClass ?? ""}`} />
      }
      title={title}
      sub={
        sub
          ? `${sub.split(",")[0]} · ${meta?.label ?? ""}`
          : (meta?.label ?? "")
      }
      active={active}
      onPick={() => onPick({ lat: s.lat, lon: s.lon }, s.display_name)}
    />
  )
}

function emptyLabel(loading: boolean, failed: boolean): string {
  if (loading) {
    return "tražim…"
  }
  return failed
    ? "pretraga trenutno ne radi, pokušaj ponovno"
    : "nema rezultata"
}

/** Height left for the list above the on-screen keyboard. The keyboard covers
 * the page without resizing it, and /karta doesn't scroll, so a taller list
 * would hide its last rows for good. */
function useRoomBelow() {
  const ref = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState<number>()
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) {
      return
    }
    const measure = () => {
      const top = ref.current?.getBoundingClientRect().top ?? 0
      setRoom(Math.max(120, viewport.offsetTop + viewport.height - top - 14))
    }
    measure()
    viewport.addEventListener("resize", measure)
    viewport.addEventListener("scroll", measure)
    return () => {
      viewport.removeEventListener("resize", measure)
      viewport.removeEventListener("scroll", measure)
    }
  }, [])
  return { ref, room }
}

/** The suggestion list, no taller than the space above the keyboard. */
function SuggestionPanel({ children }: { children: React.ReactNode }) {
  const { ref, room } = useRoomBelow()
  return (
    <DropdownPanel className="top-full right-0 left-0 mt-1.5 origin-top">
      <div
        ref={ref}
        className="overflow-y-auto overscroll-contain pb-1"
        style={{ maxHeight: room }}
      >
        {children}
      </div>
    </DropdownPanel>
  )
}

function Dropdown({
  results,
  recents,
  query,
  loading,
  failed,
  showMyLocation,
  activeIndex,
  onRemoveOrigin,
  onPick,
  onMyLocation,
}: {
  results: Array<GeocodeSuggestion>
  recents: Array<Recent>
  query: string
  loading: boolean
  failed: boolean
  showMyLocation: boolean
  /** Keyboard highlight — indices follow dropdownItems() order. */
  activeIndex: number
  onRemoveOrigin: (() => void) | null
  onPick: (p: LatLon, label: string) => void
  onMyLocation: () => void
}) {
  // Row indices must mirror dropdownItems() — keep the two in sync.
  const myLocationIdx = onRemoveOrigin ? 1 : 0
  const resultsStart = myLocationIdx + (showMyLocation ? 1 : 0)
  const shownResults = results.slice(0, 5)
  const recentsStart = resultsStart + shownResults.length
  return (
    <SuggestionPanel>
      {onRemoveOrigin && (
        <DropdownRow
          icon={<IconCrossLarge size={15} className="text-poi-hospital" />}
          title="Ukloni polazište"
          tone="red"
          divider
          active={activeIndex === 0}
          onPick={onRemoveOrigin}
        />
      )}
      {showMyLocation && (
        <DropdownRow
          icon={<MyLocationIcon />}
          title="Moja lokacija"
          tone="blue"
          divider
          active={myLocationIdx === activeIndex}
          onPick={onMyLocation}
        />
      )}
      {query.length >= 2 && results.length === 0 && (
        <DropdownSection label={emptyLabel(loading, failed)} />
      )}
      {results.length > 0 && (
        <>
          <DropdownSection label="rezultati" />
          {shownResults.map((s, i) => (
            <ResultRow
              key={`${s.lat}${s.lon}`}
              s={s}
              active={resultsStart + i === activeIndex}
              onPick={onPick}
            />
          ))}
        </>
      )}
      {recents.length > 0 && (
        <>
          <DropdownSection label="nedavno" divider={results.length > 0} />
          {recents.map((r, i) => (
            <DropdownRow
              key={r.label}
              icon={
                <span className="size-[11px] rounded-full border-[1.5px] border-ink-faint/60" />
              }
              title={splitName(r.label).title}
              tone="ink-2"
              active={recentsStart + i === activeIndex}
              onPick={() => onPick({ lat: r.lat, lon: r.lon }, r.label)}
            />
          ))}
        </>
      )}
    </SuggestionPanel>
  )
}

/** Flat action list in dropdown render order — drives arrow keys + Enter. */
function dropdownItems(args: {
  results: Array<GeocodeSuggestion>
  recents: Array<Recent>
  showMyLocation: boolean
  onRemoveOrigin: (() => void) | null
  onPick: (p: LatLon, label: string) => void
  onMyLocation: () => void
}): Array<{ run: () => void; isResult: boolean }> {
  const items: Array<{ run: () => void; isResult: boolean }> = []
  if (args.onRemoveOrigin) {
    const run = args.onRemoveOrigin
    items.push({ run, isResult: false })
  }
  if (args.showMyLocation) {
    items.push({ run: args.onMyLocation, isResult: false })
  }
  for (const s of args.results.slice(0, 5)) {
    items.push({
      run: () => args.onPick({ lat: s.lat, lon: s.lon }, s.display_name),
      isResult: true,
    })
  }
  for (const r of args.recents) {
    items.push({
      run: () => args.onPick({ lat: r.lat, lon: r.lon }, r.label),
      isResult: false,
    })
  }
  return items
}

/** Arrow keys move the highlight, Enter picks (bare Enter = first result).
 * The single dropdownItems() list is the one source of order + count. */
function useDropdownKeyboard(args: {
  open: boolean
  highlight: number
  setHighlight: (h: number) => void
  itemArgs: Parameters<typeof dropdownItems>[0]
}) {
  const { open, highlight, setHighlight, itemArgs } = args
  // Only the count is needed per render (to clamp the highlight); the closure
  // list is built on demand inside the keydown handler, and only while open.
  const items = open ? dropdownItems(itemArgs) : []
  // Results can shrink under the highlight — treat out-of-range as none.
  const activeIndex = highlight < items.length ? highlight : -1

  const onKeyNav = (e: React.KeyboardEvent) => {
    if (!open || items.length === 0) {
      return
    }
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setHighlight((activeIndex + 1) % items.length)
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setHighlight((activeIndex - 1 + items.length) % items.length)
    } else if (e.key === "Enter") {
      e.preventDefault()
      const item =
        activeIndex >= 0 ? items[activeIndex] : items.find((i) => i.isResult)
      item?.run()
    }
  }

  return { activeIndex, onKeyNav }
}

const nothing = () => {}

const EARLY_LIST = (
  <EarlyAddress
    words={{
      results: "rezultati",
      searching: emptyLabel(true, false),
      failed: emptyLabel(false, true),
      none: emptyLabel(false, false),
    }}
    kinds={Object.fromEntries(GEOCODE_KIND_META)}
    sample={
      <SuggestionPanel>
        {/* raw: a mask inside the hidden sample would not draw in the copy. */}
        <DropdownRow
          icon={<MyLocationIcon mode="raw" />}
          title="Moja lokacija"
          tone="blue"
          divider
          onPick={nothing}
        />
        <DropdownSection label="rezultati" />
        <DropdownRow
          icon={<span className="size-[9px] rounded-full" />}
          title="-"
          sub="-"
          onPick={nothing}
        />
      </SuggestionPanel>
    }
  />
)

/** Takes over what EarlyAddress found and what the rider picked from it. */
function useEarlyAddress(
  inputRef: React.RefObject<HTMLInputElement | null>,
  onFound: (results: Array<GeocodeSuggestion>) => void,
  onPick: (picked: GeocodeSuggestion | undefined) => void
) {
  const take = useEffectEvent((input: HTMLInputElement) => {
    input.dispatchEvent(new Event(TAKEN_OVER))
    const { found, pick } = input.dataset
    const results = parseJson<Array<GeocodeSuggestion>>(found ?? "[]")
    if (pick !== undefined) {
      onPick(results[Number(pick)])
    } else if (input === document.activeElement) {
      onFound(results)
    }
  })
  useLayoutEffect(() => {
    if (inputRef.current) {
      take(inputRef.current)
    }
  }, [inputRef])
}

type RowKind = "origin" | "dest"

function SearchRow({
  kind,
  icon,
  value,
  placeholder,
  inputRef,
  onChange,
  onFocus,
  onBlur,
  onKeyNav,
  onClear,
  showClear,
  trailing,
}: {
  kind: RowKind
  icon: React.ReactNode
  value: string
  placeholder: string
  inputRef: React.RefObject<HTMLInputElement | null>
  onChange: (v: string) => void
  onFocus: () => void
  onBlur: () => void
  onKeyNav: (e: React.KeyboardEvent) => void
  onClear: () => void
  showClear: boolean
  trailing?: React.ReactNode
}) {
  useEarlyInput(inputRef, (early) => {
    onFocus()
    if (early !== value) {
      onChange(early)
    }
  })
  return (
    <label className="flex items-center gap-3 px-3.5 py-[13px]">
      {icon}
      <input
        ref={inputRef}
        type="text"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            inputRef.current?.blur()
          } else {
            onKeyNav(e)
          }
        }}
        placeholder={placeholder}
        aria-label={kind === "origin" ? "Polazište" : "Odredište"}
        title={value || undefined}
        className="w-full bg-transparent font-heros text-body leading-5 text-ink outline-none placeholder:text-ink-muted"
      />
      {showClear ? (
        <button
          type="button"
          aria-label="Očisti unos"
          onPointerDown={(e) => e.preventDefault()}
          onClick={onClear}
          className="-my-3 -mr-2 flex size-11 shrink-0 items-center justify-center text-ink-faint transition-colors duration-150 hover:text-ink-muted active:scale-[0.97]"
        >
          <IconCrossLarge size={15} />
        </button>
      ) : (
        trailing
      )}
    </label>
  )
}

/** Resting-state ✕ on a filled row — one click clears the value. */
function ClearValueButton({
  label,
  onClick,
}: {
  label: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="-my-3 -mr-2 flex size-11 shrink-0 items-center justify-center text-ink-faint transition-colors duration-150 hover:text-ink-muted active:scale-[0.97]"
    >
      <IconCrossLarge size={15} />
    </button>
  )
}

function useRowWiring(args: {
  originName: string | null
  destName: string | null
  onSelectOrigin: (p: LatLon, label?: string) => void
  onSelectDest: (p: LatLon, label?: string) => void
  onUseMyLocation: () => void
}) {
  const { query, setQuery, results, loading, failed, clear, seed } =
    useAddressSearch()
  const [activeRow, setActiveRow] = useState<RowKind | null>(null)
  const [highlight, setHighlight] = useState(-1)
  const { recents, add: addRecent } = useRecents()
  const originRef = useRef<HTMLInputElement>(null)
  const destRef = useRef<HTMLInputElement>(null)

  const pick = useCallback(
    (row: RowKind, p: LatLon, label?: string) => {
      if (label) {
        addRecent({ label, lat: p.lat, lon: p.lon })
      }
      clear()
      ;(row === "origin" ? originRef : destRef).current?.blur()
      if (row === "origin") {
        args.onSelectOrigin(p, label)
      } else {
        args.onSelectDest(p, label)
      }
    },
    // oxlint-disable-next-line react/exhaustive-deps -- callbacks stable enough
    [addRecent, clear, args.onSelectOrigin, args.onSelectDest]
  )

  useEarlyAddress(originRef, seed, (s) => {
    if (s) {
      pick("origin", { lat: s.lat, lon: s.lon }, s.display_name)
    } else {
      args.onUseMyLocation()
    }
  })

  const rowProps = (kind: RowKind) => ({
    kind,
    inputRef: kind === "origin" ? originRef : destRef,
    value:
      activeRow === kind
        ? query
        : ((kind === "origin" ? args.originName : args.destName) ?? ""),
    onChange: (v: string) => {
      setQuery(v)
      setHighlight(-1)
    },
    onFocus: () => {
      // React replays a focus from before the page came alive; by then the row
      // already holds what was typed.
      if (activeRow === kind) {
        return
      }
      setActiveRow(kind)
      setHighlight(-1)
      clear()
    },
    onBlur: () => setActiveRow(null),
    onClear: () => {
      clear()
      setHighlight(-1)
      ;(kind === "origin" ? originRef : destRef).current?.focus()
    },
    showClear: activeRow === kind && query.length > 0,
  })

  return {
    activeRow,
    originRef,
    results,
    recents,
    query,
    loading,
    failed,
    pick,
    rowProps,
    highlight,
    setHighlight,
    open: activeRow !== null,
  }
}

function SwapButton({ onSwap }: { onSwap: () => void }) {
  return (
    <button
      type="button"
      onClick={onSwap}
      aria-label="Zamijeni polazište i odredište"
      className="absolute top-1/2 right-[54px] flex size-[30px] -translate-y-1/2 items-center justify-center border border-hairline-strong bg-ground text-ink-faint transition-transform duration-150 ease-out after:absolute after:-inset-[7px] hover:text-ink-muted active:scale-[0.97]"
    >
      <IconArrowBottomTop size={14} />
    </button>
  )
}

export type SearchFieldsProps = {
  hasOrigin: boolean
  hasDest: boolean
  originName: string | null
  destName: string | null
  showSwap: boolean
  onSelectOrigin: (p: LatLon, label?: string) => void
  onSelectDest: (p: LatLon, label?: string) => void
  onSwap: () => void
  onClearOrigin: () => void
  onClearDest: () => void
  onUseMyLocation: () => void
  /** Shown in the empty origin field. */
  placeholder?: string
  /** Search before the page's scripts have loaded. */
  early?: boolean
}

export function SearchFields({
  hasOrigin,
  hasDest,
  originName,
  destName,
  showSwap,
  onSelectOrigin,
  onSelectDest,
  onSwap,
  onClearOrigin,
  onClearDest,
  onUseMyLocation,
  placeholder = "Pretraži ili klikni kartu",
  early = false,
}: SearchFieldsProps) {
  const {
    activeRow,
    originRef,
    results,
    recents,
    query,
    loading,
    failed,
    pick,
    rowProps,
    highlight,
    setHighlight,
    open,
  } = useRowWiring({
    originName,
    destName,
    onSelectOrigin,
    onSelectDest,
    onUseMyLocation,
  })

  const onMyLocation = () => {
    originRef.current?.blur()
    onUseMyLocation()
  }

  const itemArgs = {
    results,
    recents,
    showMyLocation: activeRow === "origin",
    onRemoveOrigin: activeRow === "origin" && hasOrigin ? onClearOrigin : null,
    onPick: (p: LatLon, label: string) => {
      if (activeRow) {
        pick(activeRow, p, label)
      }
    },
    onMyLocation,
  }
  const { activeIndex, onKeyNav } = useDropdownKeyboard({
    open,
    highlight,
    setHighlight,
    itemArgs,
  })

  return (
    <div className="relative">
      <FieldRows
        props={{
          hasOrigin,
          hasDest,
          originName,
          destName,
          showSwap,
          onSwap,
          onClearOrigin,
          onClearDest,
          placeholder,
        }}
        activeRow={activeRow}
        rowProps={rowProps}
        onKeyNav={onKeyNav}
      />
      {early && !hasOrigin && EARLY_LIST}
      {open && (
        <Dropdown
          {...itemArgs}
          query={query}
          loading={loading}
          failed={failed}
          activeIndex={activeIndex}
        />
      )}
    </div>
  )
}

/** The bordered two-row field stack (origin + optional destination). */
function FieldRows({
  props,
  activeRow,
  rowProps,
  onKeyNav,
}: {
  props: Pick<
    SearchFieldsProps,
    | "hasOrigin"
    | "hasDest"
    | "originName"
    | "destName"
    | "showSwap"
    | "onSwap"
    | "onClearOrigin"
    | "onClearDest"
    | "placeholder"
  >
  activeRow: RowKind | null
  rowProps: (
    kind: RowKind
  ) => Omit<
    React.ComponentProps<typeof SearchRow>,
    "icon" | "placeholder" | "trailing" | "onKeyNav"
  >
  onKeyNav: (e: React.KeyboardEvent) => void
}) {
  const { hasOrigin, hasDest, originName, destName, showSwap } = props
  const resting = activeRow === null
  return (
    <div
      className={
        resting
          ? "border border-hairline-strong"
          : "border-2 border-zg-blue [&>label]:px-[13px] [&>label:first-child]:pt-3 [&>label:last-child]:pb-3"
      }
    >
      <SearchRow
        {...rowProps("origin")}
        onKeyNav={onKeyNav}
        icon={<OriginRing active={hasOrigin || activeRow === "origin"} />}
        placeholder={
          hasOrigin
            ? (originName ?? "Novo polazište…")
            : (props.placeholder ?? "")
        }
        trailing={
          hasOrigin && resting ? (
            <ClearValueButton
              label="Ukloni polazište"
              onClick={props.onClearOrigin}
            />
          ) : undefined
        }
      />
      {hasOrigin && (
        <>
          <div className="ml-10 h-px bg-hairline" />
          <SearchRow
            {...rowProps("dest")}
            onKeyNav={onKeyNav}
            icon={<DestSquare active={destName !== null} />}
            placeholder="Odredište · traži ili klikni kartu"
            trailing={
              hasDest && resting ? (
                <ClearValueButton
                  label="Ukloni odredište"
                  onClick={props.onClearDest}
                />
              ) : undefined
            }
          />
        </>
      )}
      {showSwap && resting && <SwapButton onSwap={props.onSwap} />}
    </div>
  )
}
