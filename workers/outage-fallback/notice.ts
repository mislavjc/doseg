import type { Saved } from "./index"

/** The page for what cannot work without the server, in the look of the site's
 * own error pages (components/error-page.tsx, DESIGN.md). */

function font(saved: Saved, name: string): string {
  return Object.keys(saved.files).find((path) => path.includes(name)) ?? ""
}

const STYLE = `
:root{--ink:oklch(.145 0 0);--ink-muted:oklch(.5 .014 248.082);--ink-faint:oklch(.568 .011 248);--blue:oklch(.477 .197 261.44);--navy:oklch(.419 .186 263.112)}
*{box-sizing:border-box;margin:0;padding:0}
body{min-height:100svh;display:flex;flex-direction:column;background:#fff;color:var(--ink);font:16px/24px Heros,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--blue);text-decoration:none}a:hover{color:var(--navy)}
header{display:flex;justify-content:center;padding:32px 16px 0}
header a{display:flex;align-items:center;gap:11px;min-height:44px;font:12px/16px ui-monospace,Menlo,monospace;color:var(--ink)}
header b{font-weight:400;color:var(--blue)}
main{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:40px;padding:56px 16px;text-align:center}
.label{font:12px/16px ui-monospace,Menlo,monospace;color:var(--ink-faint)}
h1{margin:8px 0;font-size:16px;line-height:22px;letter-spacing:-.01em;font-weight:700}
.body{max-width:520px;color:var(--ink-muted);text-wrap:balance}
ul{width:100%;max-width:240px;list-style:none;text-align:left}
li{position:relative;display:flex;align-items:center;gap:16px;height:48px;font-family:ui-monospace,Menlo,monospace}
li a{display:flex;align-items:center;height:44px}
li:before{content:"";position:relative;z-index:1;width:12px;height:12px;border-radius:50%;background:var(--blue)}
li:after{content:"";position:absolute;left:5px;top:0;bottom:0;width:2px;background:var(--blue)}
li:first-child:after{top:50%}
li:nth-last-child(2):after{background:linear-gradient(var(--blue) 50%,transparent 50%)}
li:nth-last-child(2) ~ li:after{top:0;bottom:50%;width:0;background:none;border-left:2px dotted var(--ink-faint)}
li:last-child:before{background:#fff;border:2px solid var(--ink-faint)}
`

export function notice(saved: Saved, path: string): string {
  const isMap = path === "/karta" || path === "/"
  const title = isMap
    ? "Karta se uskoro vraća."
    : "Ova stranica se uskoro vraća."
  return `<!doctype html>
<html lang="hr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title.slice(0, -1)} | Doseg</title>
<link rel="icon" href="/icon.png">
<style>
@font-face{font-family:Heros;font-weight:400;font-display:swap;src:url("${font(saved, "TeXGyreHeros_Regular")}") format("woff2")}
@font-face{font-family:Heros;font-weight:700;font-display:swap;src:url("${font(saved, "TeXGyreHeros_Bold")}") format("woff2")}${STYLE}</style>
</head>
<body>
<header><a href="/"><img src="/doseg-mark.png" alt="" width="34" height="25"><span>doseg<b>.hr</b></span></a></header>
<main>
<div>
<p class="label">kratak prekid</p>
<h1>${title}</h1>
<p class="body">Poslužitelj se ponovno pokreće. Vozni redovi linija i stranice stanica rade i dalje.</p>
</div>
<nav aria-label="izlazi"><ul>
<li><a href="/linije">sve linije</a></li>
<li><a href="/stanice">sve stanice</a></li>
<li><a href="">pokušaj ponovno</a></li>
</ul></nav>
</main>
</body>
</html>
`
}
