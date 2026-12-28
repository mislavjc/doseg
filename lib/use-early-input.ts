"use client"

import { useEffectEvent, useLayoutEffect } from "react"
import type { RefObject } from "react"

/** The page shows its fields before the script that runs them has loaded, and
 * a rider can already be typing. Hands that text over once, where React would
 * otherwise reset the field to empty. */
export function useEarlyInput(
  ref: RefObject<HTMLInputElement | null>,
  onEarlyInput: (value: string) => void
) {
  const adopt = useEffectEvent(onEarlyInput)
  useLayoutEffect(() => {
    const input = ref.current
    if (input && input === document.activeElement) {
      adopt(input.value)
    }
  }, [ref])
}
