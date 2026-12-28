import type { ReactNode } from "react"

/**
 * JSX that renders to an HTML string, the way React's server renderer writes
 * it: what early/show.tsx is compiled against in place of react/jsx-runtime.
 * Covers what the components it renders use: no styles, refs or hooks.
 */
interface Html {
  html: string
}

type Child = ReactNode | Html | Array<Child>
type Attribute = Child | (() => void)

interface Props {
  children?: Child
  [attribute: string]: Attribute
}

const ESCAPES = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#x27;"],
])

const escape = (text: string) =>
  text.replaceAll(/[&<>"']/gu, (c) => ESCAPES.get(c) ?? c)

export function toHtml(node: Child): string {
  if (Array.isArray(node)) {
    return node.map((child: Child) => toHtml(child)).join("")
  }
  if (typeof node === "object" && node !== null && "html" in node) {
    return node.html
  }
  return typeof node === "string" || typeof node === "number"
    ? escape(String(node))
    : ""
}

export function jsx(
  type: string | ((props: Props) => Child),
  props: Props
): Html {
  if (typeof type === "function") {
    return { html: toHtml(type(props)) }
  }
  const { children, ...attributes } = props
  const written = Object.entries(attributes)
    .map(([name, value]) => {
      const attribute = name === "className" ? "class" : name
      return typeof value === "string"
        ? ` ${attribute}="${escape(value)}"`
        : value === true
          ? ` ${attribute}=""`
          : ""
    })
    .join("")
  return { html: `<${type}${written}>${toHtml(children)}</${type}>` }
}

export const jsxs = jsx
export const Fragment = ({ children }: Props) => children
