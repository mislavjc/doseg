"use client"

import { useSyncExternalStore } from "react"
import type { ReactNode } from "react"

const never = () => () => {}

/** Sent to the input when React runs it: the script lets go of everything. */
export const TAKEN_OVER = "doseg:preuzeto"

/**
 * Finds and takes an address while the page's scripts are still loading, which
 * on a slow phone is most of the wait. It copies its rows out of the hidden
 * sample, so they look like the list React opens later, and leaves what it
 * found and what was picked on the input for SearchFields to take over.
 */
const SCRIPT = `(function (words, kinds) {
  var list = document.currentScript.previousElementSibling
  var sample = list.previousElementSibling.firstElementChild
  var input = list.parentElement.querySelector("input")
  var view = window.visualViewport
  var results = []
  var timer
  var asked = 0
  var over = new AbortController()
  var until = { signal: over.signal }
  function fit() {
    var box = list.firstElementChild && list.firstElementChild.firstElementChild
    if (box && view) {
      box.style.maxHeight = Math.max(120, view.offsetTop + view.height - box.getBoundingClientRect().top - 14) + "px"
    }
  }
  function draw(note) {
    if (!list.firstElementChild) {
      list.append(sample.cloneNode(true))
    }
    var box = list.firstElementChild.firstElementChild
    var parts = sample.firstElementChild.children
    var rows = [box.firstElementChild]
    if (note || results.length) {
      var heading = parts[1].cloneNode(true)
      heading.firstElementChild.textContent = note || words.results
      rows.push(heading)
    }
    results.forEach(function (found) {
      var row = parts[2].cloneNode(true)
      var name = found.display_name.split(",")
      var kind = kinds[found.kind || "place"]
      row.firstElementChild.firstElementChild.className += " " + kind.dotClass
      row.lastElementChild.firstElementChild.textContent = name[0].trim()
      row.lastElementChild.lastElementChild.textContent = (name[1] ? name[1].trim() + " \\u00b7 " : "") + kind.label
      rows.push(row)
    })
    box.replaceChildren.apply(box, rows)
    fit()
  }
  function search() {
    var query = input.value
    var mine = ++asked
    clearTimeout(timer)
    delete input.dataset.pick
    if (query.length < 2) {
      results = []
      draw()
      return
    }
    draw(results.length ? "" : words.searching)
    timer = setTimeout(function () {
      fetch("/api/geocode?q=" + encodeURIComponent(query), until)
        .then(function (res) { return res.ok ? res.json() : Promise.reject() })
        .then(function (found) { return [found.slice(0, 5), words.none] }, function () { return [[], words.failed] })
        .then(function (answer) {
          if (mine === asked && !over.signal.aborted) {
            results = answer[0]
            input.dataset.found = JSON.stringify(results)
            if (document.activeElement === input) {
              draw(results.length ? "" : answer[1])
            }
          }
        })
    }, 350)
  }
  function pick(index) {
    asked++
    clearTimeout(timer)
    if (index >= 0) {
      input.value = results[index].display_name
    }
    input.dataset.pick = index
    input.blur()
  }
  input.addEventListener("input", search, until)
  input.addEventListener("focus", function () { draw() }, until)
  input.addEventListener("blur", function () { list.replaceChildren() }, until)
  input.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && results.length) {
      pick(0)
    }
  }, until)
  list.addEventListener("pointerdown", function (event) { event.preventDefault() })
  list.addEventListener("click", function (event) {
    var row = event.target.closest("button")
    if (row) {
      pick([].indexOf.call(list.querySelectorAll("button"), row) - 1)
    }
  })
  if (view) {
    view.addEventListener("resize", fit, until)
    view.addEventListener("scroll", fit, until)
  }
  input.addEventListener("${TAKEN_OVER}", function () {
    clearTimeout(timer)
    over.abort()
  }, until)
  if (document.activeElement === input) {
    draw()
  }
})`

/** `sample` is the open list with one result in it. Only the server's HTML
 * carries this; it is gone once React runs the field. */
export function EarlyAddress({
  sample,
  words,
  kinds,
}: {
  sample: ReactNode
  words: { results: string; searching: string; failed: string; none: string }
  kinds: Record<string, { dotClass: string; label: string }>
}) {
  const served = useSyncExternalStore(
    never,
    () => false,
    () => true
  )
  if (!served) {
    return null
  }
  const script =
    typeof window === "undefined"
      ? `${SCRIPT.replaceAll(/\n\s*/gu, "\n")}(${JSON.stringify(words)},${JSON.stringify(kinds)})`
      : ""
  return (
    <>
      <div hidden>{sample}</div>
      <div suppressHydrationWarning dangerouslySetInnerHTML={{ __html: "" }} />
      <script
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: script }}
      />
    </>
  )
}
