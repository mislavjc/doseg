import { HOLD_RESTORED } from "@/lib/stored-pages/restored"

export function HoldRestored() {
  return (
    <script
      dangerouslySetInnerHTML={{
        __html: HOLD_RESTORED.replaceAll(/\n\s*/gu, "\n"),
      }}
    />
  )
}
