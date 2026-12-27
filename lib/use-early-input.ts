"use client"

import { useEffectEvent, useLayoutEffect } from "react"
import type { RefObject } from "react"

/** The page shows its fields before the script that runs them has loaded; on a
 * slow phone the rider can already be typing. Hands over that text once, where
 * React would otherwise reset the field to empty. */
export function useEarlyInput(
  ref: RefObject<HTMLInputElement | null>,
  onEarlyInput: (value: string, focused: boolean) => void
) {
  const adopt = useEffectEvent(onEarlyInput)
  useLayoutEffect(() => {
    const input = ref.current
    if (input) {
      const focused = input === document.activeElement
      if (focused || input.value) {
        adopt(input.value, focused)
      }
    }
  }, [ref])
}
