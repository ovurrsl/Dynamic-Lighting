import type { Metadata } from 'next'
import Link from 'next/link'

import { CONTACT_EMAIL, GITHUB_REPO_URL, SITE_NAME } from '#data/site'

export const metadata: Metadata = {
  title: 'Kullanım Koşulları',
  description:
    'AmbiFlux Apache-2.0 açık kaynak lisansı, yerel ekran yakalama gizliliği ve hizmet koşulları.',
  alternates: {
    canonical: '/terms'
  }
}

export default function TermsPage () {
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
          <h1 className="text-2xl font-semibold">Kullanım Koşulları ve Gizlilik</h1>
          <p className="text-sm leading-relaxed text-muted">
            AmbiFlux kontrol paneli ve bağlı araçların kullanımına ilişkin temel ilkeler.
          </p>
        </div>

      <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-6 text-surface-foreground">
        <h2 className="text-base font-medium">1. Açık Kaynak Lisansı</h2>
        <p className="text-sm leading-relaxed text-muted">
          AmbiFlux yazılımı Apache-2.0 lisansı kapsamında &ldquo;olduğu gibi&rdquo; sunulur. Lisans
          metnine{' '}
          <a
            className="text-foreground underline underline-offset-4"
            href={GITHUB_REPO_URL}
            rel="noopener noreferrer"
            target="_blank"
          >
            GitHub deposu
          </a>{' '}
          üzerinden erişilebilir.
        </p>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-6 text-surface-foreground">
        <h2 className="text-base font-medium">2. Yerel Ekran Yakalama ve Veri Gizliliği</h2>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-sm leading-relaxed text-muted">
          <li>
            Ekran paylaşımı ve yakalama kareleri yalnızca tarayıcınızda veya Chrome eklentisi içinde
            yerel olarak işlenir; görüntü verileri hiçbir zaman sunucuya aktarılmaz.
          </li>
          <li>
            Seri port erişimi (Web Serial) kullanıcının açık tarayıcı izniyle yalnızca seçilen
            LED denetleyici aygıtına renk kareleri gönderir.
          </li>
          <li>
            Uygulama tamamen ücretsizdir; kullanıcı hesabı, lisans anahtarı veya veritabanı
            kullanılmaz. Monitör profilleri yalnızca tarayıcınızın <code>localStorage</code>{' '}
            alanında saklanır.
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-6 text-surface-foreground">
        <h2 className="text-base font-medium">3. İletişim</h2>
        <p className="text-sm leading-relaxed text-muted">
          Koşullar veya veri kullanımı hakkında sorularınız için{' '}
          <a
            className="text-foreground underline underline-offset-4"
            href={`mailto:${CONTACT_EMAIL}`}
          >
            {CONTACT_EMAIL}
          </a>{' '}
          adresinden bize ulaşabilirsiniz.
        </p>
      </section>
      </main>
    </>
  )
}
