export function PlatformLabel({
  name,
  direction,
  kvart,
}: {
  name: string
  direction: string
  kvart: string | null
}) {
  return (
    <span className="flex min-w-0 flex-col font-mono text-label wrap-anywhere text-ink-faint">
      <span className="font-heros text-body text-ink transition-colors group-hover:text-zg-blue">
        {name}
      </span>
      <span>{direction}</span>
      {kvart && <span>{kvart}</span>}
    </span>
  )
}
