/**
 * Runs in <head> before the page's scripts. When one of them fails to load, a
 * page that is already readable would otherwise be replaced by the error page,
 * or stay deaf to taps for good. Instead the failure is kept from the bundler
 * and the file is asked for again until it comes. The query skips an error some
 * cache kept; the attribute goes back to the plain path before the script runs,
 * because a chunk registers itself under the address its tag shows.
 *
 * A 404 means a newer build has replaced the file, so the page is loaded again.
 * Not twice within a minute: if the file is still missing, the page stays as is.
 */
const SCRIPT = `(function () {
  var tries = {}
  var waiting = {}
  function reloadOnce() {
    try {
      if (Date.now() - Number(sessionStorage.getItem("doseg:osvjezeno")) > 60000) {
        sessionStorage.setItem("doseg:osvjezeno", Date.now())
        location.reload()
      }
    } catch (e) {}
  }
  function load(path, url) {
    var script = document.createElement("script")
    script.src = url
    document.head.append(script)
    script.setAttribute("src", path)
  }
  function ask(path) {
    if (waiting[path]) {
      return
    }
    waiting[path] = true
    tries[path] = (tries[path] || 0) + 1
    setTimeout(function () {
      var url = path + "?ponovno=" + Date.now()
      fetch(url, { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(15000) })
        .then(function (res) { return res.status }, function () { return 0 })
        .then(function (status) {
          waiting[path] = false
          if (status === 404) {
            reloadOnce()
          } else if (status === 200) {
            load(path, url)
          } else {
            ask(path)
          }
        })
    }, Math.min(250 * Math.pow(2, tries[path]), 15000))
  }
  addEventListener("error", function (event) {
    var src = event.target instanceof HTMLScriptElement && event.target.getAttribute("src")
    if (src && src.startsWith("/_next/static/")) {
      event.stopImmediatePropagation()
      ask(src)
    }
  }, true)
})()`

export function ScriptRecovery() {
  return (
    <script
      dangerouslySetInnerHTML={{ __html: SCRIPT.replaceAll(/\n\s*/gu, "\n") }}
    />
  )
}
