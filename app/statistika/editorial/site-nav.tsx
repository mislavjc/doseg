import Image from "next/image"
import Link from "next/link"
import { DisclosureMenu } from "@/components/disclosure-menu"
import { cn } from "@/lib/utils"

/**
 * Site nav — contained ~640px white bar that sits over the hero map, framed by
 * ASCII corner brackets. Logo mark + "Doseg" wordmark left, mono links right
 * (active = ink, rest = muted). Mobile collapses the links into an "izbornik"
 * disclosure (native <details>). Matches Paper node 1O6-0.
 */

export const NAV_LINKS = [
  { label: "statistika", href: "/statistika" },
  { label: "linije", href: "/linije" },
  { label: "kvartovi", href: "/kvartovi" },
  { label: "stanice", href: "/stanice" },
  { label: "bajs", href: "/bajs" },
  { label: "promjene", href: "/promjene" },
  { label: "o projektu", href: "/o-projektu" },
] as const

export function NavLink({
  label,
  href,
  active,
  className,
}: {
  label: string
  href: string
  active: boolean
  className?: string
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "shrink-0 font-mono text-label whitespace-nowrap transition-colors duration-150",
        active ? "text-ink" : "text-ink-muted hover:text-ink",
        className
      )}
    >
      {label}
    </Link>
  )
}

const Bracket = ({ char, className }: { char: string; className: string }) => (
  <span
    aria-hidden
    className={cn(
      "pointer-events-none absolute font-mono text-body leading-4 text-ink-faint",
      className
    )}
  >
    {char}
  </span>
)

export function SiteNav({
  active,
  className,
}: {
  active?: string
  className?: string
}) {
  return (
    <div
      className={cn(
        "relative flex w-[640px] max-w-[calc(100%-1rem)] items-center bg-white px-[18px] py-1.5",
        className
      )}
    >
      <Bracket char="⌜" className="top-[3px] left-1.5" />
      <Bracket char="⌝" className="top-[3px] right-1.5" />
      <Bracket char="⌞" className="bottom-[1px] left-1.5" />
      <Bracket char="⌟" className="right-1.5 bottom-[1px]" />

      <div className="flex w-full items-center justify-between gap-3 max-sm:flex-wrap">
        <Link href="/" className="-my-3 flex shrink-0 items-center gap-2 py-3">
          <Image
            src="/doseg-mark.png"
            alt="Doseg"
            width={28}
            height={21}
            className="h-[21px] w-7 object-contain"
            priority
          />
          <span className="font-mono text-label">
            <span className="text-ink">doseg</span>
            <span className="text-zg-blue">.hr</span>
          </span>
        </Link>

        {/* Desktop: inline links */}
        <nav className="hidden items-center gap-5 sm:flex">
          {NAV_LINKS.map((l) => (
            <NavLink
              key={l.href}
              label={l.label}
              href={l.href}
              active={active === l.label}
            />
          ))}
        </nav>

        {/* Mobile: izbornik disclosure */}
        <DisclosureMenu label="izbornik">
          {NAV_LINKS.map((l) => (
            <NavLink
              key={l.href}
              label={l.label}
              href={l.href}
              active={active === l.label}
              className="flex min-h-11 items-center"
            />
          ))}
        </DisclosureMenu>
      </div>
    </div>
  )
}
