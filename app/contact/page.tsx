import type { Metadata } from 'next'
import Link from 'next/link'

import { CONTACT_EMAIL, GITHUB_ORG_URL, GITHUB_REPO_URL, SITE_NAME } from '#data/site'

export const metadata: Metadata = {
  title: 'İletişim',
  description: 'AmbiFlux ekibiyle e-posta ve GitHub üzerinden doğrudan iletişim kanalları.',
  alternates: {
    canonical: '/contact'
  }
}

export default function ContactPage () {
  return (
    <>
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4 px-6 pt-6">
        <nav aria-label="Sayfa gezintisi">
          <Link
            className="inline-flex min-h-11 items-center text-sm text-muted underline-offset-4 hover:text-foreground hover:underline"
            href="/"
          >
            ← Kontrol Paneline Dön
          </Link>
        </nav>
        <span className="text-xs text-muted">{SITE_NAME}</span>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold">İletişim</h1>
          <p className="text-sm leading-relaxed text-muted">
            Donanım uyumluluğu, ekran yakalama, hata bildirimleri veya güvenlik geri bildirimleri
            için aşağıdaki kanallardan ulaşabilirsiniz.
          </p>
        </div>

      <section className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-6 text-surface-foreground">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-medium text-foreground">E-posta</h2>
          <a
            className="text-sm text-muted underline underline-offset-4 hover:text-foreground"
            href={`mailto:${CONTACT_EMAIL}`}
          >
            {CONTACT_EMAIL}
          </a>
        </div>

        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-medium text-foreground">Hata Bildirimi ve Öneriler</h2>
          <a
            className="text-sm text-muted underline underline-offset-4 hover:text-foreground"
            href={`${GITHUB_REPO_URL}/issues`}
            rel="noopener noreferrer"
            target="_blank"
          >
            {`${GITHUB_REPO_URL}/issues`}
          </a>
        </div>

        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-medium text-foreground">Geliştirici Profili</h2>
          <a
            className="text-sm text-muted underline underline-offset-4 hover:text-foreground"
            href={GITHUB_ORG_URL}
            rel="noopener noreferrer"
            target="_blank"
          >
            {GITHUB_ORG_URL}
          </a>
        </div>
      </section>
      </main>
    </>
  )
}
