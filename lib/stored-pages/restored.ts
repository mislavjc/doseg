/**
 * Runs in <head>, before anything is painted. A browser that brings a tab back,
 * or goes back to a page, may take its own copy without asking the server, and
 * the page then looks as if it had just come. Its times are held until the
 * answer (components/open-tab-check.tsx).
 *
 * The browser usually says so (type 2). Not on its word alone: only an address
 * this tab has opened before has a history.state, which Next writes, so one from
 * more than 10 minutes ago is held too. A reload (type 1) asks the server.
 */
export const HOLD_RESTORED = `(function () {
  var type = performance.navigation ? performance.navigation.type : 0
  var last = 0
  try {
    last = Number(sessionStorage.getItem("doseg-opened"))
    sessionStorage.setItem("doseg-opened", Date.now())
  } catch (e) {}
  if (type === 2 || (type === 0 && history.state && Date.now() - last > 600000)) {
    document.documentElement.setAttribute("data-timetable-held", "")
  }
})()`
