import type { Metadata, Viewport } from "next"
import { geistMono, heros } from "@/app/fonts/root"
import { JsonLd } from "@/app/statistika/editorial/json-ld"
import { PlausibleProvider } from "@/components/plausible-provider"
import { Agentation } from "@/components/agentation"
import { HoldRestored } from "@/components/hold-restored"
import { OpenTabCheck } from "@/components/open-tab-check"
import { PrefetchOnTouch } from "@/components/prefetch-on-touch"
import { ScriptRecovery } from "@/components/script-recovery"
import { StoredPages } from "@/components/stored-pages"
import { color } from "@/lib/design-tokens"
import SwrProvider from "@/lib/swr-config"

import "./globals.css"

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: color.ground,
}

export const metadata: Metadata = {
  metadataBase: new URL("https://doseg.hr"),
  title: "Doseg | Zagreb Transit Reachability",
  description:
    "Interaktivna karta dosega javnog prijevoza u Zagrebu. Pogledaj dokle možeš stići tramvajem i busom u 15 ili 30 minuta.",
  openGraph: {
    title: "Doseg | Zagreb Transit Reachability",
    description:
      "Interaktivna karta dosega javnog prijevoza u Zagrebu. Pogledaj dokle možeš stići tramvajem i busom u 15 ili 30 minuta.",
    type: "website",
    url: "/",
    siteName: "Doseg",
    locale: "hr_HR",
    images: [{ url: "/og.jpg", width: 1200, height: 630, type: "image/jpeg" }],
  },
  twitter: {
    card: "summary_large_image",
  },
}

const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "Doseg",
  alternateName: "doseg.hr",
  url: "https://doseg.hr",
  description:
    "Vozni red svake ZET linije, imenik svih stanica i dostupnost po kvartu. Uz interaktivnu kartu dosega javnog prijevoza u Zagrebu.",
  inLanguage: "hr",
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="hr"
      // HoldRestored sets an attribute before React starts.
      suppressHydrationWarning
      className={`antialiased ${geistMono.variable} ${heros.variable} font-sans`}
    >
      <head>
        <HoldRestored />
        <ScriptRecovery />
      </head>
      <body>
        <JsonLd data={websiteJsonLd} />
        <PlausibleProvider />
        <StoredPages />
        <OpenTabCheck />
        <PrefetchOnTouch />
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:bg-ink focus:px-4 focus:py-2 focus:text-ground focus:outline-none"
        >
          Preskoči na sadržaj
        </a>
        <SwrProvider>{children}</SwrProvider>
        <Agentation />
      </body>
    </html>
  )
}
