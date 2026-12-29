# DESIGN.md: doseg's design system

Read this before building or changing UI. Every token, utility and component named here exists in the code; anything not listed does not exist, and inventing it is a bug. Rules marked **[test]** or **[lint]** fail CI (`lib/design-rules.test.ts`, `oxlint.config.ts`). The test scans `app/`, `components/`, `lib/` and `hooks/`, OG cards included; only `lib/generated/` (ts-rs types, no UI) is skipped.

The character in one line: a white page, one blue, two type sizes, sharp corners, mono lowercase labels. Calm wins over busy.

## Where things live

| What | File |
| --- | --- |
| Colour tokens, type utilities, shadows, easing | `app/globals.css` (`:root` and `@theme`) |
| Hex mirror for Satori, MapLibre, canvas | `lib/design-tokens.ts` **[test: must equal `:root`]** |
| Editorial component kit | `app/statistika/editorial/primitives.tsx` |
| `/karta` panel kit | `components/home/ui/` |
| Header band | `app/statistika/editorial/hero.tsx` + `site-nav.tsx`; line pages open with `LineNav` and put the route map band (`app/linije/line-hero.tsx`) below the next departures, stops and timetable; the `/linije` directory opens with `LineNav` too, so its search field and number index sit on the first phone screen |
| Fonts | `app/fonts/root.ts` |
| Plurals | `plural()` in `app/linije/copy.ts` |

## Workflow

- **Design in Paper first, then port 1:1.** File "Doseg - Statistika ideation". Pull exact values with the Paper MCP (`get_jsx`, `get_computed_styles`), never by eye from a screenshot. New artboards land on whatever page is open in the Paper app, so check the page first.
- **Any visual change ships with its screenshot diff.** The Playwright baselines in `e2e/__screenshots__/` compare at zero tolerance; run `bun run e2e:update`, look at every changed PNG, and explain each one in the PR.

## Typography

Two sizes, period. Hierarchy comes from weight (400/700), colour and space, never from size. **[test]**

| Utility | Face | Size / leading | Use |
| --- | --- | --- | --- |
| `text-head font-bold` | TeX Gyre Heros (`font-heros`) | 16 / 22, -0.01em | headings, hooks, emphasised figures |
| `text-body` | TeX Gyre Heros | 16 / 24 | prose, values, buttons |
| `text-label` | Geist Mono (`font-mono`) | 12 / 16 | eyebrows, labels, data cells, units, nav, breadcrumbs |

- No other size exists: no `text-xs`…`text-9xl`, no `text-[Npx]`, inline and SVG `fontSize` only 12 or 16. **[test]**
- Heros ships 400 and 700 only. On Heros use `font-bold` or nothing; `font-medium` silently renders as 400. Geist Mono is variable, so `font-bold` on a label is fine.
- Leading is 16, 22 or 24. The one exception is a 12px row at 20px (`text-label leading-5`) where a Paper frame sets it.
- Numbers that line up or update (timetables, ranks, scores, minutes, reach counts) get `tabular-nums`.
- Measure: `Section width="article"` is 620px (~78 characters of Heros), `width="wide"` is 840px for side-by-side map sections. A standalone copy block inside a wider layout caps at 520-560px.
- Labels are mono lowercase, never `uppercase` or tracked caps. **[test]**
- If you add a `--text-*` size to `@theme` (you shouldn't), register it in `lib/utils.ts` or `cn()` drops it next to a text colour. **[test]**
- OG cards (`app/api/og/`) are a 600x315 layout shipped @2x, so the pair is 32px Heros Bold / 24px Geist Mono, plus one display numeral (the "30:00" convention). **[test]**
- Name a face through `font-heros` / `font-mono`, or `var(--font-heros)` / `var(--font-mono)` where only a string fits (SVG `fontFamily`, MapLibre DOM markers, `cssText`). Never write the family name: `next/font` registers Heros under a generated name, so `'TeX Gyre Heros'` silently falls back to system-ui. OG cards are the exception, since Satori registers its TTFs by family name. **[test]**
- SVG text never sits under a computed `viewBox`, which would scale it off the two sizes. **[test]** The one exception is the dither hero label (`components/dither-hero.tsx`): its `viewBox` is the band's 1x CSS size and the label marks a spot on the map, so it has to scale with the `slice`-cropped image to stay on that spot.
- Font: TeX Gyre Heros, decided. Allo B (ROND 0, 500/400 with Geist Mono) was compared on the real pages and rejected; see Taste › "Heros stays".
- Two sanctioned exceptions, both legacy: `/statistika/podaci` sections and the tram map still render Inter (`app/fonts/inter.ts`). Never scope Inter to a new route.

## Colour

Light mode only, white ground, one blue. Components use the semantic utilities below; never a primitive (`--gray-948`, `--blue-477`), never a Tailwind palette colour (`slate-*`, `blue-*`), never a literal. **[test: colour literals in TS/TSX are capped per file and can only go down]**

| Token (utility) | Use |
| --- | --- |
| `ink` | headings, emphasis, primary text, solid dark fills |
| `ink-2` | body prose (the `Body` default) |
| `ink-muted` | secondary text, captions, trailing notes |
| `ink-faint` | eyebrows, mono labels, units, column headers |
| `ink-ghost` | departed times and disabled states only; never content someone must read |
| `ground` | the page; white text and marks on a blue or ink solid |
| `surface`, `track` | chips and subtle cards; bar tracks and light dividers |
| `hairline`, `hairline-strong` | 1px rules: faint default, strong for visible dividers and outlines |
| `zg-blue` | the accent: links, active states, the one solid button |
| `navy` | ranking near-end, destination marker, hover on a blue solid |
| `highlight` | hover highlight on the 3D map and ranking rows (var only) |
| `blue-pale`, `blue-wash`, `row-tint`, `chip-blue`, `surface-blue` | blue tints: off-peak bars, current-hour row, hovered dropdown row, step chips, onboarding header |
| `rank-100` → `rank-0` | score ramp ends; fills come from `scoreColor()` in `lib/score-color.ts` |
| `note-bg` / `note-ink`, `poi-*` | the polazak data-story note; POI markers and their sidebar counts |

Which text colour?

```
Is it on a zg-blue, navy or ink solid?
 ├── Yes → text-ground (white)
 └── No
      ├── Departed / disabled? → text-ink-ghost
      ├── A mono label, eyebrow, unit or column header? → text-ink-faint
      ├── Secondary prose or a caption? → text-ink-muted
      ├── Body prose? → text-ink-2
      └── Heading, emphasis, a key figure → text-ink
```

- The ink ramp has four readable steps with visible gaps: `ink` L 0.145, `ink-2` L 0.303, `ink-muted` L 0.50, `ink-faint` L 0.568. Never add a step between them or merge two; pick the role from the flowchart.
- Every text pair in use clears WCAG AA 4.5:1 on its real ground except `ink-ghost` (deliberate, see above) and `ink-faint` on the tinted podaci rows (legacy). Check a new pair before shipping it; contrast repairs move OKLCH L only.
- Values are OKLCH. Primitives are named by lightness x1000 (`--gray-948` is `oklch(0.948 …)`) and live only in `:root`. New colour means a new primitive on its ramp's hue plus a semantic token, then the `@theme` mirror, then `lib/design-tokens.ts` if a renderer needs hex.
- Renderers that can't read CSS variables (Satori OG cards, MapLibre paint, canvas) import hex from `lib/design-tokens.ts`. Never paste a token's hex.
- Data colours stay data, outside the token system: ZET line colours (`lib/zagreb-tram-network.ts`, line JSON), map mode colours (`lib/transit.ts`, `lib/mode-colors.ts`), the reach ramp (`lib/reach-ramp.ts`).
- CSS colour literals go in `app/globals.css` only. **[test]**

### Where literals are allowed

Each file below keeps a capped number of colour literals in TS/TSX; the cap can only go down, and no other file may hold one. **[test]**

| File | Why it keeps literals |
| --- | --- |
| `lib/design-tokens.ts` | the hex mirror of `:root` itself |
| `lib/mode-colors.ts`, `lib/transit.ts`, `lib/reach-ramp.ts` | data palettes: map mode colours and the reach ramp |
| `lib/map-styles.ts`, `components/home/map-canvas.tsx` | MapLibre paint on `/karta`: basemap tint, route casing, the fallback leg colour, the out-of-reach and bike-share dot colours |
| `app/statistika/bajs-station-map.tsx` | the same out-of-reach grey as `/karta`, in MapLibre paint |
| `app/kvartovi/sections.tsx` | the two comparison-series blues in the kvart bars |
| `app/api/og/home-card.tsx` | the counter-row separator dot from the Paper OG frame |
| `app/promjene/lib.ts`, `app/promjene/timeline.tsx` | legacy: the archive's own greys predate the tokens. Frozen; moving them onto `ink-faint`/`hairline` is a visible restyle of `/promjene`, so it ships with its own baselines |

## Surfaces, corners, borders

- **Sharp corners everywhere.** No `rounded-*` on boxes, chips, buttons, rows, popovers, images. `rounded-full` is for circles only (route dots, rail dots, rings, spinners). **[test]**
- Borders: 1px `hairline`/`hairline-strong` for structure, 2px `zg-blue` or `ink` for emphasis (timelines, the search box, the active segment). Nothing in between.
- Shadows only on things that float over a map or the page: `shadow-map` (map controls), `shadow-panel`, `shadow-dropdown` (menus, map popups), `shadow-soft` (nav menu), `shadow-ticket`. Cards on the page get a hairline, not a shadow.
- Separating areas: a 2px `ground` (white) cut between fills, with tints at 80%, instead of a stroke.

## Components

Reach for the kit before writing a raw `<p className=…>`. On editorial, line, stop, kvart and static pages use `app/statistika/editorial/primitives.tsx`. Inside the `/karta` panel use `components/home/ui/`. `app/statistika/stat-typography.tsx` is the legacy podaci kit: never import it into new code. No third kit.

| Primitive | Use it for | Not for |
| --- | --- | --- |
| `EditorialShell` | the page `<main>` (white ground, skip-link target) | nested wrappers |
| `Section width="article" \| "wide" \| "full"` | every vertical block (56/80px rhythm). `article` is the default; `wide` for map + bands side by side; `full` when the section sizes itself | ad-hoc `py-*` blocks |
| `Eyebrow` | the mono lowercase line above a heading | body labels inside a table (use `MonoLabel`) |
| `Hook` / `PageTitle` | section heading (h2) / the page's one h1, both 16/22 bold | anything bigger: there is no bigger |
| `Body` / `BodyMuted` | prose / trailing notes and captions | labels |
| `Strong` | inline emphasis in prose | headings |
| `MonoLabel` | column headers, units, small data captions | eyebrows above a heading |
| `Chip` | methodology and metadata tags (surface fill, sharp) | buttons or links |
| `Hairline strong?` | a 1px rule; `strong` when it must read as a divider | borders on boxes |

```tsx
// Correct (app/statistika/editorial/pristup.tsx)
<Section id="pristup">
  <div className="flex flex-col gap-6">
    <Eyebrow>pristup</Eyebrow>
    <Hook>Jaz počinje prije tramvaja.</Hook>
    …
  </div>
</Section>

// Incorrect: a third size, a palette colour, caps and a radius
<h2 className="text-xl font-semibold text-slate-800">Pristup</h2>
<span className="rounded-md uppercase tracking-wide">metodologija</span>
```

## Icons

One bundle: `@central-icons-react/square-outlined-radius-0-stroke-2` (square join and radius 0 match the sharp design; stroke 2 holds at 12-20px). Import each icon from its own path and colour it with a text utility. **[lint]**

```tsx
import { IconBus } from "@central-icons-react/square-outlined-radius-0-stroke-2/IconBus"
<IconBus size={16} className="text-ink-muted" />
```

Never the package index, `@central-icons-react/all`, another Central variant, or another icon set. **[lint]** Prefer a Central glyph over a new inline SVG. Name quirks: no `IconTram` or plain `IconSearch`; use `IconTrainFrontView`, `IconQuickSearch`.

## Copy (Croatian)

- Say *kvart*, never *četvrt* (SEO-locked; masculine declensions). **[test]**
- No em-dashes anywhere; use hyphens. **[test]**
- Templated copy on pSEO pages keeps stop and terminal names in the nominative ("s terminala Črnomerec", never "s Črnomerca"). Automated declension of 300+ stop names will embarrass you.
- Pluralise through `plural()` in `app/linije/copy.ts`.

## Taste

Rules learned from Mislav's corrections. Each carries its reason; extend the reason, not just the wording.

- **One size, more weight.** When a screen grows a third font size, collapse it back into 16/12 and carry the hierarchy with weight, colour and space.
  Why: "too many font sizes, unify". A second size per role made pages read as patchwork, and the two-size system is the house style.
  <!-- Captain brief 2026-12-03, quoting Mislav: "too many font sizes, unify" -->
- **Calm beats complete.** Show the minimum by default and reveal the rest on selection: one marker style, tags and labels only for the selected item or line, everything else dimmed to 30%.
  Why: the live tram map with a tag on every tram was "too busy". Density that is honest but loud loses to a calm default.
  <!-- 2026-12-02 (DOSE-16 live layer): "it's too busy" -->
- **Previews are sharp 2x exports, never scaled-down posters.** Render a preview at the size it is shown, at 2x device pixels; don't shrink a large poster render to fit.
  Why: scaled-down renders read as "low quality" next to the crisp UI type.
  <!-- Captain brief 2026-12-03, quoting Mislav on DOSE-16 previews: "low quality" -->
- **Geometric, but true to the city.** Schematic forms are octilinear (0/45/90°) on a grid, and still keep realistic bounds: kvarts keep their honest relative size and position, and the Sava stays where the city is.
  Why (*inferred*, to confirm): the clarity of a diagram without misrepresenting Zagreb.
  <!-- DOSE-16 passes 10-15: octilinear Sava and kvart edges, area-share checks -->
- **Edges: more distinct, but not much more.** Separate adjacent fills with a 2px white cut and tints at 80%, not a darker stroke or a heavier tint.
  Why: borders should be "more distinct but not too much"; style (b) was his pick.
  <!-- DOSE-16 pass 14: Mislav's style (b), 2px white cut + washes at 80% -->
- **Borrow structure, never trace.** Use references (the NYC subway map's type, Vignelli, INAT, Beck) for their rules: weights, spacing, how labels sit. Never copy a reference's drawing 1:1.
  Why: inspiration is structure. He loves the NYC subway map's type, and the medium-for-names idea comes from it, but doseg's map is its own.
  <!-- Captain brief 2026-12-03 -->
- **A replacement asset matches the old one 1:1.** When a source or service is swapped (CARTO tiles → OSM re-render), the new output must look like the old one before anything else changes.
  Why: "I need it 1:1 to old way". The swap is plumbing, not a redesign.
  <!-- DOSE-7 (#54): "I need it 1:1 to old way" -->
- **Heros stays.** The text face is TeX Gyre Heros 400/700. Don't propose another face for the 16px voice.
  Why: Mislav compared it against Allo B (500/400) on the real pages and kept Heros: the Helvetica texture is the house voice, and Allo was warmer, wider and re-wrapped paragraphs.
  <!-- 2026-12-06: "heros, b" (DOSE-31 font picker, renders/DOSE-31/font-picker/) -->
- **Grey steps must read as steps.** `--ink-faint` stays at WCAG AA (`#72777d`, 4.52:1 on white), and `--ink-muted` sits clearly darker at L 0.50 (`#5d646b`, 6.0:1). When a contrast fix pulls two greys together, darken the upper one; don't merge them.
  Why: option (b). Labels and secondary prose are different roles, and the hierarchy needs a visible step between them, not two near-identical greys.
  <!-- 2026-12-06: "heros, b" (b = darken ink-muted to ~L 0.50) -->
- **Departed times may sit below AA.** `--ink-ghost` (1.6:1) is for departed times and disabled states only.
  Why: it signals "gone"; raising it would erase the past/next distinction in the timetable. Accepted by Mislav with the ink-ramp pick.
  <!-- 2026-12-06 -->
- **Light mode only, white ground, one blue.** No dark mode, no second accent, no tinted page grounds.
  Why (*inferred*, to confirm): the site's identity is the white page with Zagreb blue.
  <!-- AGENTS.md; Captain brief 2026-12-03 -->
