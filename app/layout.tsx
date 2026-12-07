import type { Metadata, Viewport } from 'next'
import { headers } from 'next/headers'

import { SiteFooter } from '#components/SiteFooter'
import { WebMcpTools } from '#components/WebMcpTools'
import {
  buildHomepageJsonLd,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_TITLE,
  SITE_URL
} from '#data/site'
import { THEME_INIT_SCRIPT } from '#lib/theme'

import './styles.css'

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: SITE_TITLE,
    template: `%s | ${SITE_NAME}`
  },
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: '/'
  },
  openGraph: {
    type: 'website',
    url: SITE_URL,
    siteName: SITE_NAME,
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    locale: 'tr_TR'
  }
}

export const viewport: Viewport = {
  colorScheme: 'dark'
}

const HOMEPAGE_JSON_LD = JSON.stringify(buildHomepageJsonLd()).replace(/</g, '\\u003c')

/**
 * Replaces the Vite index.html.
 *
 * Dark by default. HeroUI v3 puts the light palette on :root, so dark needs the
 * class and the data attribute; the CSS variables do not follow
 * prefers-color-scheme on their own. An RGB control panel is used in a dim room,
 * so light-by-default would be the wrong first impression.
 */
export default async function RootLayout ({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined

  return (
    <html lang="tr" className="dark" data-theme="dark" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
          nonce={nonce}
        />
      </head>
      <body className="bg-background text-foreground">
        <script
          dangerouslySetInnerHTML={{ __html: HOMEPAGE_JSON_LD }}
          nonce={nonce}
          type="application/ld+json"
        />
        <WebMcpTools />
        <div className="flex min-h-dvh flex-col">
          <div className="flex-1">{children}</div>
          <SiteFooter />
        </div>
      </body>
    </html>
  )
}
