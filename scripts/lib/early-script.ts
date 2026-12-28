import { join } from "node:path"

import { rolldown } from "rolldown"

const EARLY = join(import.meta.dirname, "..", "..", "app", "linije", "early")

/** app/linije/early/show.tsx as one minified function expression that takes
 *  the line's data, with JSX compiled to strings instead of React elements. */
export async function bundleEarlyScript(): Promise<string> {
  const bundle = await rolldown({
    input: join(EARLY, "show.tsx"),
    platform: "browser",
    resolve: {
      alias: {
        "react/jsx-runtime": join(EARLY, "jsx-runtime.ts"),
        "@": join(EARLY, "..", "..", ".."),
      },
    },
    transform: {
      target: "es2022",
      jsx: { runtime: "automatic", development: false },
    },
  })
  const { output } = await bundle.generate({
    format: "iife",
    name: "early",
    minify: true,
    comments: false,
  })
  await bundle.close()
  return `(data=>{${output[0].code.trim()}early.show(data)})`
}
