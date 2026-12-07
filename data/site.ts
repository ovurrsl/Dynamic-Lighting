import { APP_VERSION } from '#data/version'

export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
  'http://localhost:3000'
).replace(/\/+$/, '')

export const SITE_NAME = 'AmbiFlux'
export const SITE_TITLE = 'AmbiFlux — Ekranı Takip Eden Monitör Arkası Ambilight'
export const SITE_DESCRIPTION =
  'Ekranı takip eden monitör arkası ambilight kontrol paneli: tarayıcı yakalama motoru, Chrome eklentisi ve Arduino/ESP32-S3 seri protokolü.'

export const CONTACT_EMAIL =
  process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim() || 'contact@ambiflux.app'

export const CONTACT_PHONE =
  process.env.NEXT_PUBLIC_CONTACT_PHONE?.trim() || ''

export const ORG_LOCALITY =
  process.env.NEXT_PUBLIC_ORG_LOCALITY?.trim() || 'Istanbul'

export const ORG_COUNTRY =
  process.env.NEXT_PUBLIC_ORG_COUNTRY?.trim() || 'TR'

export const GITHUB_ORG_URL = 'https://github.com/ovurrsl'
export const GITHUB_REPO_URL = 'https://github.com/ovurrsl/Dynamic-Lighting'
export const SAME_AS = [GITHUB_REPO_URL, GITHUB_ORG_URL] as const

export interface PublicPageMeta {
  path: '/' | '/about' | '/contact' | '/terms'
  title: string
  description: string
  changeFrequency: 'weekly' | 'monthly' | 'yearly'
  priority: number
}

export const PUBLIC_PAGES: readonly PublicPageMeta[] = [
  {
    path: '/',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    changeFrequency: 'weekly',
    priority: 1.0
  },
  {
    path: '/about',
    title: 'Hakkında — AmbiFlux',
    description:
      'AmbiFlux ekran takip eden ambilight mimarisi, donanım desteği ve açık kaynak geliştirme yaklaşımı.',
    changeFrequency: 'monthly',
    priority: 0.8
  },
  {
    path: '/contact',
    title: 'İletişim — AmbiFlux',
    description:
      'AmbiFlux ekibiyle e-posta ve GitHub üzerinden doğrudan iletişim kanalları.',
    changeFrequency: 'monthly',
    priority: 0.7
  },
  {
    path: '/terms',
    title: 'Kullanım Koşulları — AmbiFlux',
    description:
      'AmbiFlux Apache-2.0 açık kaynak lisansı, yerel ekran yakalama gizliliği ve hizmet koşulları.',
    changeFrequency: 'yearly',
    priority: 0.5
  }
]

/**
 * Builds the SEP-1649 MCP Server Card payload published at
 * `/.well-known/mcp/server-card.json`.
 */
export function buildServerCard (siteUrl = SITE_URL) {
  return {
    name: SITE_NAME,
    version: APP_VERSION,
    description: SITE_DESCRIPTION,
    protocolVersion: '2025-06-18',
    endpoint: `${siteUrl}/v1`,
    websiteUrl: siteUrl,
    documentationUrl: `${siteUrl}/llms.txt`,
    serverInfo: {
      name: 'ambiflux',
      title: SITE_NAME,
      version: APP_VERSION
    },
    transport: {
      type: 'streamable-http',
      endpoint: `${siteUrl}/v1`
    },
    capabilities: {
      resources: {
        subscribe: false,
        listChanged: false
      },
      tools: {
        listChanged: false
      }
    },
    authentication: {
      required: false,
      schemes: ['bearer']
    }
  }
}

/**
 * Builds `/robots.txt` declaring crawler access, Content-Signal directives,
 * and the canonical Sitemap URL.
 */
export function buildRobotsTxt (siteUrl = SITE_URL): string {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /v1/',
    'Content-Signal: search=yes, ai-input=yes, ai-train=no',
    '',
    `Sitemap: ${siteUrl}/sitemap.xml`,
    ''
  ].join('\n')
}

/**
 * Builds `/llms.txt` following the llmstxt.org summary format.
 */
export function buildLlmsTxt (siteUrl = SITE_URL): string {
  return [
    `# ${SITE_NAME}`,
    '',
    `> ${SITE_DESCRIPTION}`,
    '',
    `${SITE_NAME}, monitör arkası 108 LED'lik WS2812B şeritleri ekran görüntüsüyle gerçek zamanlı eşleyen bir web kontrol paneli, Chrome MV3 eklentisi ve Arduino/ESP32-S3 AFX seri protokolü sunar.`,
    '',
    '## Pages',
    '',
    `- [Control Panel](${siteUrl}/): Ana ambilight kontrol düzlemi, canlı renk seçici, monitör yerleşimi, tarayıcı yakalama ve Web Serial bağlantısı.`,
    `- [About](${siteUrl}/about): Mimari, tarayıcı yakalama motoru, Chrome eklentisi ve donanım uyumluluğu hakkında bilgi.`,
    `- [Contact](${siteUrl}/contact): Destek ve hata bildirimi iletişim bilgileri.`,
    `- [Terms](${siteUrl}/terms): Apache-2.0 lisansı, yerel işleme ve gizlilik ilkeleri.`,
    '',
    '## Machine-Readable Endpoints',
    '',
    `- [MCP Server Card](${siteUrl}/.well-known/mcp/server-card.json): SEP-1649 sunucu tanım kartı.`,
    `- [Sitemap](${siteUrl}/sitemap.xml): Dizinlenebilir tüm genel sayfalar.`,
    `- [Robots](${siteUrl}/robots.txt): Tarayıcı kuralları, Content-Signal ve Sitemap bildirimleri.`,
    `- [Homepage Markdown](${siteUrl}/api/markdown?path=%2F): Ana sayfanın Markdown temsili (\`Accept: text/markdown\` ile doğrudan sunulur).`,
    `- [Health](${siteUrl}/healthz): Süreç sağlık kontrolü.`,
    `- [Readiness](${siteUrl}/readyz): Hazırlık durumu kontrolü.`,
    '',
    '## API',
    '',
    `- \`${siteUrl}/v1/version\`: Uygulama ve protokol sürümü.`,
    `- \`${siteUrl}/v1/updates/manifest\`: Güncelleme bildirim manifesti.`,
    '',
    '## Contact & Source',
    '',
    `- Email: [mailto:${CONTACT_EMAIL}](mailto:${CONTACT_EMAIL})`,
    `- Repository: [ovurrsl/Dynamic-Lighting](${GITHUB_REPO_URL})`,
    `- Maintainer: [ovurrsl](${GITHUB_ORG_URL})`,
    ''
  ].join('\n')
}

/**
 * Builds Schema.org JSON-LD graph embedded on the homepage covering Organization,
 * WebSite, SoftwareApplication, and WebPage nodes with `sameAs` and contact info.
 */
export function buildHomepageJsonLd (siteUrl = SITE_URL) {
  const organizationId = `${siteUrl}/#organization`
  const websiteId = `${siteUrl}/#website`
  const applicationId = `${siteUrl}/#application`
  const webpageId = `${siteUrl}/#webpage`

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': organizationId,
        name: SITE_NAME,
        url: siteUrl,
        description: SITE_DESCRIPTION,
        email: CONTACT_EMAIL,
        ...(CONTACT_PHONE.length > 0 ? { telephone: CONTACT_PHONE } : {}),
        address: {
          '@type': 'PostalAddress',
          addressLocality: ORG_LOCALITY,
          addressCountry: ORG_COUNTRY
        },
        contactPoint: [
          {
            '@type': 'ContactPoint',
            contactType: 'customer support',
            email: CONTACT_EMAIL,
            url: `${siteUrl}/contact`,
            availableLanguage: ['tr', 'en']
          }
        ],
        sameAs: [...SAME_AS]
      },
      {
        '@type': 'WebSite',
        '@id': websiteId,
        name: SITE_NAME,
        url: siteUrl,
        description: SITE_DESCRIPTION,
        inLanguage: 'tr',
        publisher: {
          '@id': organizationId
        }
      },
      {
        '@type': 'SoftwareApplication',
        '@id': applicationId,
        name: SITE_NAME,
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: 'Web, Chrome, Windows, macOS, Linux, Arduino, ESP32-S3',
        softwareVersion: APP_VERSION,
        url: siteUrl,
        license: 'https://www.apache.org/licenses/LICENSE-2.0',
        description: SITE_DESCRIPTION,
        publisher: {
          '@id': organizationId
        },
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD'
        }
      },
      {
        '@type': 'WebPage',
        '@id': webpageId,
        url: `${siteUrl}/`,
        name: SITE_TITLE,
        description: SITE_DESCRIPTION,
        inLanguage: 'tr',
        isPartOf: {
          '@id': websiteId
        },
        about: {
          '@id': applicationId
        },
        publisher: {
          '@id': organizationId
        }
      }
    ]
  }
}

/**
 * Returns a Markdown representation of any supported public page for agent
 * content negotiation (`Accept: text/markdown`), or `null` if unknown.
 */
export function buildPageMarkdown (
  pathname: string,
  siteUrl = SITE_URL
): string | null {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname

  switch (normalized) {
    case '/':
      return [
        `# ${SITE_TITLE}`,
        '',
        `Canonical: ${siteUrl}/`,
        '',
        `> ${SITE_DESCRIPTION}`,
        '',
        '## Özellikler',
        '',
        '- **Canlı Kontrol Paneli:** Sabit renk, parlaklık, kenar örneklemesi ve doğrusal 16-bit sRGB düzeltmesi.',
        '- **Tarayıcı ve Chrome Eklentisi Yakalaması:** `MediaStreamTrackProcessor` + `OffscreenCanvas` ile düşük gecikmeli ekran renk çıkarımı ve arka plan sekme kararlılığı.',
        '- **Doğrudan Web Serial & AFX Protokolü:** Arduino Nano R4 ve ESP32-S3 cihazlarına yüksek hızlı kare iletimi.',
        '- **Yerel Profiller ve Ücretsiz Kullanım:** Hesap, lisans veya veritabanı gerektirmez; ayarlar yalnızca tarayıcıdaki `localStorage` alanında saklanır.',
        '',
        '## Bağlantılar',
        '',
        `- [Hakkında](${siteUrl}/about)`,
        `- [İletişim](${siteUrl}/contact) · [mailto:${CONTACT_EMAIL}](mailto:${CONTACT_EMAIL})`,
        `- [Kullanım Koşulları](${siteUrl}/terms)`,
        `- [llms.txt](${siteUrl}/llms.txt)`,
        `- [MCP Server Card](${siteUrl}/.well-known/mcp/server-card.json)`,
        `- [GitHub](${GITHUB_REPO_URL})`,
        ''
      ].join('\n')

    case '/about':
      return [
        '# Hakkında — AmbiFlux',
        '',
        `Canonical: ${siteUrl}/about`,
        '',
        `${SITE_NAME}, monitör arkası WS2812B LED şeritleri ekran içeriğiyle senkronize eden açık kaynaklı bir ambilight kontrol sistemidir.`,
        '',
        '## Mimari Bileşenleri',
        '',
        '- **Next.js Kontrol Düzlemi:** Ücretsiz tarayıcı içi kontrol paneli ve yerel profil depolama.',
        '- **Motor (`lib/engine`):** Yerleşim, kenar örnekleme, renk düzeltme, zamansal yumuşatma ve AFX çerçeve kodlaması.',
        '- **Chrome MV3 Eklentisi:** Chromium sekme kısıtlamasını aşmak için offscreen document üzerinde sürekli yakalama.',
        '- **Donanım Protokolü:** Arduino ve ESP32-S3 uyumlu yüksek hızlı seri iletişim.',
        '',
        '## Bağlantılar',
        '',
        `- [Ana Sayfa](${siteUrl}/)`,
        `- [İletişim](${siteUrl}/contact)`,
        `- [Kullanım Koşulları](${siteUrl}/terms)`,
        `- [GitHub Deposu](${GITHUB_REPO_URL})`,
        ''
      ].join('\n')

    case '/contact':
      return [
        '# İletişim — AmbiFlux',
        '',
        `Canonical: ${siteUrl}/contact`,
        '',
        'Destek talepleri, donanım uyumluluğu soruları ve güvenlik bildirimleri için aşağıdaki kanallardan ulaşabilirsiniz:',
        '',
        `- **E-posta:** [mailto:${CONTACT_EMAIL}](mailto:${CONTACT_EMAIL})`,
        `- **Hata Bildirimleri (GitHub Issues):** [${GITHUB_REPO_URL}/issues](${GITHUB_REPO_URL}/issues)`,
        `- **Kaynak Kod:** [${GITHUB_REPO_URL}](${GITHUB_REPO_URL})`,
        '',
        `- [Ana Sayfa](${siteUrl}/) · [Hakkında](${siteUrl}/about) · [Kullanım Koşulları](${siteUrl}/terms)`,
        ''
      ].join('\n')

    case '/terms':
      return [
        '# Kullanım Koşulları ve Gizlilik — AmbiFlux',
        '',
        `Canonical: ${siteUrl}/terms`,
        '',
        '## Lisans',
        '',
        'AmbiFlux kaynak kodu Apache-2.0 lisansı altında sunulmaktadır.',
        '',
        '## Yerel Ekran Yakalama ve Gizlilik',
        '',
        '- Ekran yakalama kareleri yalnızca tarayıcınızda veya Chrome eklentisinde yerel olarak işlenir; renk örnekleri sunucuya yüklenmez.',
        '- Uygulama ücretsizdir; kullanıcı hesabı, lisans anahtarı veya harici veritabanı kullanılmaz.',
        '- Kaydedilen monitör yerleşimi ve kalibrasyon profilleri yalnızca tarayıcınızın `localStorage` alanında tutulur.',
        '',
        '## İletişim',
        '',
        `- [mailto:${CONTACT_EMAIL}](mailto:${CONTACT_EMAIL})`,
        `- [Ana Sayfa](${siteUrl}/) · [Hakkında](${siteUrl}/about) · [İletişim](${siteUrl}/contact)`,
        ''
      ].join('\n')

    default:
      return null
  }
}
