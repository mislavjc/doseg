import { IconArrowLeft } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconArrowLeft"
import { IconArrowRight } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconArrowRight"
import Link from "next/link"
import type { ReactNode } from "react"

import { formatHrDate } from "@/lib/hr-date"
import { cn } from "@/lib/utils"

import { Body, Eyebrow, Hook, MonoLabel } from "./primitives"

/**
 * Composite blocks shared across the editorial pSEO pages (linije, kvartovi,
 * stanice). Built from the primitives kit; one implementation each so the
 * line/stop/kvart pages stay visually identical instead of re-rolling markup.
 */

// ── Section header (eyebrow + hook + lede) ──────────────────────────────────

export function SectionHeader({
  eyebrow,
  accent = false,
  hook,
  children,
  className,
}: {
  eyebrow: ReactNode
  /** Blue eyebrow — elevates a section as the star (e.g. kvart scorecard). */
  accent?: boolean
  hook: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <header className={cn("pb-8", className)}>
      <Eyebrow className={accent ? "text-zg-blue" : undefined}>
        {eyebrow}
      </Eyebrow>
      <Hook className="mt-4">{hook}</Hook>
      {Boolean(children) && (
        <Body className="mt-3 max-w-[520px] text-ink-muted">{children}</Body>
      )}
    </header>
  )
}

// ── Fact row (dotted-leader "label …… value") ───────────────────────────────

export function FactRow({
  label,
  value,
  href,
  divided = false,
}: {
  label: string
  value: string
  /** Links the value (e.g. a stop's kvart → the kvart page). */
  href?: string
  /** Bottom hairline per row (drops on the last) — for bordered fact lists. */
  divided?: boolean
}) {
  return (
    <div
      className={cn(
        "flex items-baseline gap-3 py-[9px]",
        divided && "border-b border-hairline last:border-b-0"
      )}
    >
      <span className="min-w-0 font-heros text-body wrap-break-word text-ink-muted">
        {label}
      </span>
      <span className="h-[13px] min-w-0 flex-1 border-b border-dotted border-hairline-strong" />
      {href ? (
        <Link
          href={href}
          className="max-w-[calc(100%-5.5rem)] shrink-0 text-right font-mono text-body text-zg-blue transition-colors hover:text-navy"
        >
          {value}
        </Link>
      ) : (
        <span className="max-w-[calc(100%-5.5rem)] shrink-0 text-right font-mono text-body text-ink">
          {value}
        </span>
      )}
    </div>
  )
}

// ── Breadcrumb (mono trail at the top of a page) ────────────────────────────

export function Breadcrumb({
  trail,
}: {
  trail: Array<{ label: string; href?: string }>
}) {
  return (
    <p className="font-mono text-label text-ink-faint">
      {trail.map((seg, i) => (
        // oxlint-disable-next-line react/no-array-index-key -- labels can repeat within a trail and the trail is static, so position is the identity
        <span key={`${seg.label}-${i}`}>
          {i > 0 && " / "}
          {seg.href ? (
            <Link
              href={seg.href}
              className="text-zg-blue transition-colors hover:text-navy"
            >
              {seg.label}
            </Link>
          ) : (
            seg.label
          )}
        </span>
      ))}
    </p>
  )
}

// ── Line-number badge (tram = filled blue, bus = outline) ───────────────────

export function LineBadge({
  broj,
  mode,
  href,
}: {
  broj: string
  /** Omit for the always-filled inline badge used in list rows. */
  mode?: "tram" | "bus"
  href?: string
}) {
  const outline = mode === "bus"
  const cls = cn(
    "flex min-h-6 min-w-[34px] shrink-0 items-center justify-center px-1.5 font-mono text-label",
    outline
      ? "border border-zg-blue bg-white text-zg-blue"
      : "bg-zg-blue text-white"
  )
  const title = mode
    ? `${mode === "tram" ? "tramvaj" : "autobus"} ${broj}`
    : undefined
  return href ? (
    <Link href={href} className={cls} title={title}>
      {broj}
    </Link>
  ) : (
    <span className={cls} title={title}>
      {broj}
    </span>
  )
}

// ── Pill link (outline chip; muted = non-clickable) ─────────────────────────

export function PillLink({
  href,
  children,
  muted = false,
  className,
}: {
  href?: string
  children: ReactNode
  muted?: boolean
  className?: string
}) {
  const base = "px-3.5 py-1.5 font-mono text-body leading-5 transition-colors"
  if (href && !muted) {
    return (
      <Link
        href={href}
        className={cn(
          base,
          "border border-zg-blue text-zg-blue hover:bg-zg-blue hover:text-white",
          className
        )}
      >
        {children}
      </Link>
    )
  }
  return (
    <span className={cn(base, "border border-hairline-strong text-ink-muted")}>
      {children}
    </span>
  )
}

// ── Jump links (in-page anchors under a page title) ─────────────────────────

export function JumpLinks({
  links,
}: {
  links: Array<{ href: string; label: string; className?: string }>
}) {
  return (
    <nav aria-label="na ovoj stranici" className="flex flex-wrap gap-2 pt-6">
      {links.map((l) => (
        <PillLink key={l.href} href={l.href} className={l.className}>
          {l.label}
        </PillLink>
      ))}
    </nav>
  )
}

// ── Prev / next pager ───────────────────────────────────────────────────────

/** `value` is the optional trailing/leading text (e.g. a line number); the
 * directional arrow is always a central icon. */
type PagerLink = { href: string; label: string; value?: string }

export function PrevNext({
  prev,
  next,
}: {
  prev?: PagerLink | null
  next?: PagerLink | null
}) {
  const value =
    "flex items-center gap-1 font-mono text-body leading-6 text-zg-blue transition-colors group-hover:text-navy"
  return (
    <nav className="flex items-start justify-between">
      {prev ? (
        <Link href={prev.href} className="group flex flex-col gap-0.5">
          <MonoLabel>{prev.label}</MonoLabel>
          <span className={value}>
            <IconArrowLeft size={16} className="shrink-0" />
            {prev.value}
          </span>
        </Link>
      ) : (
        <span />
      )}
      {next && (
        <Link
          href={next.href}
          className="group flex flex-col items-end gap-0.5"
        >
          <MonoLabel>{next.label}</MonoLabel>
          <span className={value}>
            {next.value}
            <IconArrowRight size={16} className="shrink-0" />
          </span>
        </Link>
      )}
    </nav>
  )
}

// ── Provenijencija (data-source footnote) ───────────────────────────────────

/** GTFS data-provenance line shared by the line + stop pages. */
export function Provenijencija({ date }: { date: string }) {
  return (
    <p className="font-mono text-label text-ink-faint">
      vozni red iz službenog zet gtfs feeda · podaci ažurirani{" "}
      {formatHrDate(date)}
    </p>
  )
}
