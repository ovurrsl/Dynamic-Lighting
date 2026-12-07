import type { Metadata } from 'next'
import Link from 'next/link'

import { CONTACT_EMAIL, GITHUB_REPO_URL, SITE_NAME } from '#data/site'

export const metadata: Metadata = {
  title: 'Hakkında',
  description:
    'AmbiFlux ekran takip eden ambilight mimarisi, donanım desteği ve açık kaynak geliştirme yaklaşımı.',
  alternates: {
    canonical: '/about'
  }
}

export default function AboutPage () {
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
          <h1 className="text-2xl font-semibold">Hakkında</h1>
          <p className="text-sm leading-relaxed text-muted">
            AmbiFlux, monitör arkasındaki WS2812B LED şeritlerini ekran içeriğiyle gerçek zamanlı
            olarak eşleyen açık kaynaklı bir kontrol düzlemi ve yakalama sistemidir.
          </p>
        </div>

      <section className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-6 text-surface-foreground">
        <h2 className="text-base font-medium">Sistem Mimarisi</h2>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-sm leading-relaxed text-muted">
          <li>
            <strong className="font-medium text-foreground">Kontrol Paneli:</strong> Next.js 16 ve
            HeroUI v3 ile geliştirilen panel; monitör kenar LED yerleşimini, canlı önizlemeyi ve
            doğrusal 16-bit renk düzeltmesini yönetir.
          </li>
          <li>
            <strong className="font-medium text-foreground">Yakalama Motoru:</strong>{' '}
            <code>MediaStreamTrackProcessor</code> ve <code>OffscreenCanvas</code> kullanarak
            tarayıcı içinden doğrudan veya Chrome MV3 eklentisinin offscreen document&apos;ı
            üzerinden kesintisiz kare üretir.
          </li>
          <li>
            <strong className="font-medium text-foreground">Donanım Bağlantısı:</strong> Web Serial
            API üzerinden AFX seri protokolüyle Arduino Nano R4 ve ESP32-S3 denetleyicilerine düşük
            gecikmeli kare aktarır.
          </li>
          <li>
            <strong className="font-medium text-foreground">Yerel Profiller ve Ücretsiz Kullanım:</strong>{' '}
            Tüm özellikler ücretsizdir; kullanıcı hesabı, lisans anahtarı veya bulut veritabanı
            gerektirmez. Profiller yalnızca tarayıcınızın <code>localStorage</code> alanında tutulur.
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-6 text-surface-foreground">
        <h2 className="text-base font-medium">Açık Kaynak &amp; Bağlantılar</h2>
        <p className="text-sm leading-relaxed text-muted">
          Kaynak kod Apache-2.0 lisansı ile yayımlanır. Teknik sorular için{' '}
          <a
            className="text-foreground underline underline-offset-4"
            href={`mailto:${CONTACT_EMAIL}`}
          >
            {CONTACT_EMAIL}
          </a>{' '}
          adresine yazabilir veya{' '}
          <a
            className="text-foreground underline underline-offset-4"
            href={GITHUB_REPO_URL}
            rel="noopener noreferrer"
            target="_blank"
          >
            GitHub deposunu
          </a>{' '}
          inceleyebilirsiniz.
        </p>
      </section>
      </main>
    </>
  )
}
