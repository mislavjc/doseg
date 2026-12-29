import type { KnipConfig } from "knip"

const config: KnipConfig = {
  entry: [
    "scripts/*.ts",
    "scripts/promjene/*.ts",
    "scripts/promjene/eval/*.ts",
    "lib/generated/index.ts",
    "scripts/proto/*.ts",
    // Loaded by e2e/serve.ts through NODE_OPTIONS=--import, which knip cannot follow.
    "e2e/upstream/preload.ts",
    // Bundled by scripts/lib/early-script.ts, by path.
    "app/linije/early/show.tsx",
    "app/linije/early/jsx-runtime.ts",
    // Run by hand: see .claude/skills/verify-departures.
    "app/linije/every-minute.tla.ts",
    ".claude/skills/verify-departures/break.ts",
    // Named by its wrangler.jsonc.
    "workers/zet-relay/index.ts",
    // Read and checked by path from check.ts, which the verify:update script runs.
    ".claude/skills/verify-timetable-update/model.tla.ts",
    // Bundled by workers/outage-fallback/save.ts, run by hand (see its README).
    "workers/outage-fallback/{index,save,upload}.ts",
  ],
  project: ["**/*.{ts,tsx,mjs,css}"],
  includeEntryExports: true,
  treatConfigHintsAsErrors: true,
  // ts-rs writes one export per Rust type the server can return; the barrel mirrors the crate, not what TS imports today.
  ignoreIssues: {
    "lib/generated/**": ["exports", "types"],
    "app/linije/early/*": ["exports", "duplicates"],
    // tla calls what a model exports.
    "app/linije/every-minute.tla.ts": ["exports"],
    // The model checker calls every export by name.
    ".claude/skills/verify-timetable-update/model.tla.ts": ["exports"],
  },
  // portless is the dev-proxy CLI installed globally on dev machines (bun run dev), never a dependency; pdftotext comes with poppler-utils.
  ignoreBinaries: ["portless", "pdftotext"],
  compilers: {
    css: (text: string) => [...text.matchAll(/(?<=@)import[^;]+/gu)].join("\n"),
  },
}

export default config
