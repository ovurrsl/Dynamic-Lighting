import Link from 'next/link'

import { CONTACT_EMAIL, GITHUB_REPO_URL, SITE_NAME } from '#data/site'

/**
 * Shared footer rendered across `/` and the public info pages so users and
 * automated crawlers can discover About, Contact, Terms, machine-readable
 * endpoints, and a direct `mailto:` contact link directly from the homepage.
 */
export function SiteFooter () {
  return (
    <footer className="border-t border-separator">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-6 text-xs text-muted">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium text-foreground">{SITE_NAME}</span>
          <span>Apache-2.0</span>
          <a
            className="underline-offset-4 hover:text-foreground hover:underline"
            href={`mailto:${CONTACT_EMAIL}`}
          >
            {CONTACT_EMAIL}
          </a>
        </div>

        <nav aria-label="Site bağlantıları" className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link className="underline-offset-4 hover:text-foreground hover:underline" href="/about">
            Hakkında
          </Link>
          <Link className="underline-offset-4 hover:text-foreground hover:underline" href="/contact">
            İletişim
          </Link>
          <Link className="underline-offset-4 hover:text-foreground hover:underline" href="/terms">
            Kullanım Koşulları
          </Link>
          <a
            className="underline-offset-4 hover:text-foreground hover:underline"
            href="/llms.txt"
          >
            llms.txt
          </a>
          <a
            className="underline-offset-4 hover:text-foreground hover:underline"
            href={GITHUB_REPO_URL}
            rel="noopener noreferrer"
            target="_blank"
          >
            GitHub
          </a>
        </nav>
      </div>
    </footer>
  )
}
