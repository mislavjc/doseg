/**
 * Runs in <head>, before anything is painted. A browser that brings a tab back,
 * or goes back to a page, may take its own copy without asking the server, and
 * the page then looks as if it had just come. The browser says so (type 2), and
 * the times are held until the answer (components/open-tab-check.tsx).
 */
export const HOLD_RESTORED = `(function () {
  if (performance.navigation && performance.navigation.type === 2) {
    document.documentElement.setAttribute("data-timetable-held", "")
  }
})()`
