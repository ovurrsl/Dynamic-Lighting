# Agent araçları: MCP sunucuları ve skill'ler

Dört satıcı için "HeroUI'de olan şey bunda da var mı" sorusu araştırıldı.
Cevap ikisinde evet, ikisinde **kesin hayır** — ve hayır olanlar önemli, çünkü
her ikisinin de npm'de resmî görünen bir taklidi var.

## Tek kaynak, dört ajan

Her şeyin kaynağı `agents/`: kurallar `agents/rules/`, skill'ler `agents/skills/`,
MCP listesi `agents/mcp/servers.json`. `npm run agents:sync` bunları her ajanın
okuduğu yere yazar; `npm run agents:check` kopyaların güncel olduğunu doğrular.
Üretilmiş kopyaları elle düzenlemeyin.

| Ajan | Kurallar | Skill'ler | MCP |
|---|---|---|---|
| Antigravity | `.agents/rules/` | `.agents/skills/` | `.agents/mcp_config.json` (`serverUrl`) |
| Cursor | `.cursor/rules/*.mdc` | `.cursor/skills/` | `.cursor/mcp.json` (`url`) |
| Claude Code | `CLAUDE.md` → `AGENTS.md` | `.claude/skills/` | `.mcp.json` (`type: http`) |
| Grok Build | `AGENTS.md`, `CLAUDE.md`, `.grok/rules/` | `.grok/skills/` | Claude'un `.mcp.json`'unu okur |

Grok Build yolları [docs.grok.com](https://docs.grok.com/build/features/project-rules.md)
ve [skill sayfası](https://docs.grok.com/build/features/skills-plugins-marketplaces.md)
üzerinden doğrulandı; proje düzeyinde ayrı bir MCP dosyası belgelenmiyor.
Kurulumu kontrol etmek için: `grok inspect`.

Dışarıdan bir skill eklemek için önce geçici bir dizine kurun
(`npx skills add <sahip/depo> --skill <ad> -a claude-code --copy`), okuyun,
sonra `agents/skills/<ad>/` altına kopyalayıp sync çalıştırın. Kaynakları
`skills-lock.json` kaydeder.

## Eklenenler

| Ne | Tür | Kaynak / doğrulama |
|---|---|---|
| **`heroui-react`** | MCP (stdio) | `@heroui/react-mcp@latest` (v3.2.8, `73` bileşen doğrulandı; kurulu 3.2.5 paketi `docs/` göndermediği için canlı MCP birincildir). |
| **`next-devtools`** | MCP (stdio) | `next-devtools-mcp@latest` (`vercel/next-devtools-mcp`). |
| **`chrome-devtools`** | MCP (stdio) | `chrome-devtools-mcp@latest --isolated` — Google ChromeDevTools org, Apache-2.0. Gerçek Chrome'da konsol, ağ, performans, erişilebilirlik. Web Serial ve ekran paylaşımı izin pencerelerine erişemez. |
| **`mdn`** | MCP (http) | `https://mcp.mdn.mozilla.net/` — Mozilla, MPL-2.0. MDN belgeleri ve tarayıcı uyumluluk verisi (Web Serial, WebCodecs, WebGPU). Deneysel; sorgular Mozilla'da saklanır. |
| **`context7`** | MCP (http) | `https://mcp.context7.com/mcp` — Upstash'in resmî sunucusu, hesap gerektirmez. |
| **`hostinger`** | MCP (http, OAuth) | `https://mcp.hostinger.com` — canlı site `light.opex.help` için. Yalnız işletim; uygulama kodu barındırıcıdan bağımsız kalır. |
| **`mobbin`** | MCP (http, OAuth) | `https://api.mobbin.com/mcp` — tasarım referansı, Mobbin hesabı ister. |
| **`heroui-react`, `heroui-theming`** | skill | `heroui-inc/heroui`, 2026-12-08'de `@heroui/react` 3.2.9'a yükseltmeyle birlikte resmî sürüme eşitlendi. |
| **`next-dev-loop`** | skill | `vercel/next.js` deposundan `v16.3.5` etiketinden çekildi. |
| **`find-skills`** | skill | `vercel-labs/skills`. |
| **`chrome-devtools`, `a11y-debugging`, `debug-optimize-lcp`, `memory-leak-debugging`, `troubleshooting`** | skill | `ChromeDevTools/chrome-devtools-mcp` (Google). `chrome-devtools` MCP'siyle birlikte çalışır. |
| **`chrome-extensions`** | skill | `GoogleChrome/modern-web-guidance` — MV3 eklentisi için. Aynı depodaki `modern-web-guidance` skill'i 216 dosya olduğu için depoya alınmadı; IDE plugin'i olarak kullanın. |
| **`vercel-react-best-practices`, `web-design-guidelines`** | skill | `vercel-labs/agent-skills` (Vercel). React/Next performans kuralları ve arayüz denetimi. `deploy-to-vercel`/`vercel-*` skill'leri alınmadı (barındırıcı Hostinger). |
| **`playwright-cli`** | skill | `microsoft/playwright-cli` (Microsoft). Skill global `npm install -g @playwright/cli` önerir; projede `@playwright/test` zaten var, global kurulum yapılmadı. |
| **`deploy-to-hosting`, `connect-domain`, `troubleshoot-website`, `hostinger-headless`, `hostinger-connect`** | skill | `hostinger/api-mcp-server`. |
| **Barındırıcıdan bağımsız temizlik** | — | `vercel` MCP girişi tüm kopyalardan (Claude'un `.mcp.json`'u dahil) kaldırıldı. |

HeroUI düz metin belgeleri: 3.2.8'den beri paketin içinde,
`node_modules/@heroui/react/docs/llms.txt` — kurulu sürümle birebir uyumlu, önce
buna bakın. Barındırılan kopyalar (https://heroui.com/react/llms.txt,
`llms-full.txt`, `llms-components.txt`) her zaman son sürümü anlatır.

`heroui agents-md --react --output AGENTS.md` AGENTS.md'deki dizini yeniler, ama
burada AGENTS.md üretilmiş bir dosya: komutu `--output agents/AGENTS.base.md` ile
çalıştırıp `npm run agents:sync` yapın. `heroui design-md` DESIGN.md'yi onaysız
**üzerine yazar** — bu depodaki DESIGN.md projeye özel, o komutu çalıştırmayın.
CLI Node 22.22+ ister.

**Vercel MCP** HTTP + OAuth 2.1. Depoya işlenmeye en uygun tip: dosyada hiçbir
gizli bilgi durmuyor, kimlik doğrulama tarayıcıda kişi başına yapılıyor. Ama bunun
diğer yüzü var — depoyu klonlayan herkesin `/mcp` ile kendi yetkilendirmesini
yapması gerekiyor, ve yetki verdiğinde ajan o kişinin Vercel hesabının erişimini
alıyor: deployment'lar, proje ayarları, log'lar.

**Next.js MCP** stdio, kimlik doğrulama yok, yalnız localhost. Next 16 dev
sunucusunda `/_next/mcp` endpoint'ini açıyor; bu paket ona köprü. `get_errors`,
`get_routes`, `get_compilation_issues` gibi araçlar veriyor. İki kayıt: **0.4.0,
yani 1.0 öncesi** (araç isimleri minor sürümlerde değişebilir) ve **yalnız dev
modunda işe yarıyor** — `next dev` çalışmıyorsa boş dönüyor.

**Next.js skill'i** `npx skills add ...` ile değil, doğrudan etiketli sürümden
çekildi. Gerekçesi `.claude/skills/next-dev-loop/PROVENANCE.md`'de.

## Eklenmeyenler, ve neden

### React — resmî hiçbir şey yok

React ekibi MCP sunucusu yayınlamıyor. Dört ayrı yolla doğrulandı: `@react/mcp`,
`@reactjs/mcp`, `@react/mcp-server`, `react-mcp-server` hepsi npm'de 404;
`facebook/react` deposunda `.mcp.json` yok.

npm'de `react-mcp` **var** ve sorunsuz kurulur — ama publisher'ı
`abai <aiden.bai05@gmail.com>`, yani bir şahıs. Meta değil.

Ayrıca bu projede React'e özgü bir şey eklemenin kazancı da zayıf: gerçekten
önemli olan React konuları Server/Client Component ayrımı ve `'use client'`
sınırı, ve ikisi de Next.js'in dokümante ettiği şeyler.

### Tailwind CSS v4 — resmî hiçbir şey yok

Tailwind Labs MCP sunucusu yayınlamıyor. `@tailwindcss/mcp`, `@tailwindlabs/mcp`,
`@tailwindcss/mcp-server`, `tailwind-mcp` hepsi 404.

npm'de `tailwindcss-mcp@1.1.0` **var** — publisher'ı
`void_december <a.s.nekrassov@gmail.com>`. Tailwind Labs değil.

`tailwindcss.com` makine-okunur doküman da yayınlamıyor: `/llms.txt` ve
`/llms-full.txt` 404, doküman sayfalarına `.md` eklemek de 404. llms.txt ekleyen
bir topluluk PR'ı reddedilmiş.

Tailwind 4 tarafında gerçek risk şu ve duruyor: v4, v3'ten büyük bir kopuş
(CSS-first `@theme`, `@utility`, `@custom-variant`, varsayılan olarak
`tailwind.config.js` yok, bundler başına ayrı eklenti). Çoğunlukla v3 üzerine
eğitilmiş bir ajan bunu yanlış yapıyor. Şimdilik bunu karşılayan şey mevcut
**HeroUI skill'i** — kendisi "Tailwind CSS v4 + React Aria" için yazılmış ve
oklch değişkenleri ile tema kurulumunu kapsıyor. Ayrı bir Tailwind skill'i
yazmak mümkün, ama o **resmî olmaz** — bizim yazdığımız bir şey olur, ve
mevcut olanla örtüşür.

## Kural

**Vercel, Next.js, React ve Tailwind 4 için üçüncü parti MCP sunucusu veya skill
kullanılmıyor.** Bunlar için yalnız satıcının kendi yayınladığı şey kabul ediliyor;
resmî karşılığı yoksa **hiçbir şey eklenmiyor.** Proje kararı.

Bir paketin resmî olup olmadığı isminden değil **publisher'ından** anlaşılıyor:

```bash
npm view <paket> maintainers repository.url
```

`react-mcp`, `tailwindcss-mcp` ve `add-mcp` üçü de bu testte şahıs hesabı
çıkıyor. Üçü de kurulur, üçü de çalışabilir, ama hiçbiri iddia ettiği satıcının
değil.

## Denetim

Kurulu olan her şeyin publisher'ı doğrulandı:

| Giriş | Kaynak | Publisher / Durum | Sonuç |
|---|---|---|---|
| `heroui-react` (MCP) | `@heroui/react-mcp@latest` | `juniorgarciadev`, repo `heroui-inc/heroui-mcp` | Aktif (`v3.2.8` / `73` bileşen doğrulandı) |
| `next-devtools` (MCP) | `next-devtools-mcp@latest` | `vercel-release-bot`, repo `vercel/next-devtools-mcp` | Aktif (`next dev` / `browser_eval` / `nextjs_docs`) |
| `next-dev-loop` (skill) | `vercel/next.js` @ `v16.3.5` | depo etiketinden birebir | Vercel |
| `vercel` (MCP) | `https://mcp.vercel.com` | **kaldırıldı** (barındırıcıdan bağımsız kural) | Tüm kopyalar temiz |
| `context7` (MCP) | `https://mcp.context7.com/mcp` | Upstash, repo `upstash/context7` | Eklendi |
| `hostinger` (MCP) | `https://mcp.hostinger.com` | Hostinger, repo `hostinger/api-mcp-server` | Eklendi (yalnız işletim) |
| `mobbin` (MCP) | `https://api.mobbin.com/mcp` | Mobbin, repo `mobbin/skills` | Eklendi |
| React / Tailwind 4 | — | — | Kasıtlı olarak üçüncü parti MCP eklenmedi |

### Önerilen IDE plugin'leri

Plugin'ler IDE düzeyinde kurulur, depoya kopyalanmaz. Bu projede işe yarayanlar:

| Plugin | Ne için | Durum |
|---|---|---|
| `superpowers` | Planlama, TDD, sistematik hata ayıklama, kod incelemesi akışları | Önerilir |
| `coderabbit` | Kod incelemesi ve otomatik düzeltme | Önerilir |
| `chrome-devtools-plugin` | Canlı DOM, erişilebilirlik, LCP, bellek sızıntısı | Önerilir (eklenti ve yakalama hataları için) |
| `modern-web-guidance-plugin` | Modern web ve `chrome-extensions` rehberi | Önerilir (MV3 eklentisi için) |
| `context7` | Güncel kütüphane belgeleri | MCP'si depoda; plugin isteğe bağlı |
| `mobbin` | Gerçek uygulama ekranlarından tasarım referansı | MCP'si depoda; skill'leri için plugin isteğe bağlı |
| `swarm` | Çok ajanlı ekip çalışması | İsteğe bağlı |
| `firebase` | — | **Gereksiz**: projede Firebase yok, kaldırılabilir |
| `gdrive` | — | **Gereksiz**: projede Google Drive akışı yok, kaldırılabilir |

İki nokta dürüstçe kayda geçsin:

**1. `@heroui/react-mcp` şahıs hesabından yayınlanıyor.** Maintainer
`juniorgarciadev <jrgarciadev@gmail.com>` — HeroUI'nin kurucusu, ama bir org bot'u
değil. Resmî olduğunu gösteren şey `@heroui` **scope'u** (scope'lu pakete yayın
yapmak org üyeliği gerektiriyor) ve deponun `heroui-inc` altında olması. HeroUI bu
kuralın kapsadığı dört satıcıdan biri değil ve kurulumu ayrıca istenmişti, o yüzden
duruyor. Tablodaki tek "publisher bir kişi" satırı bu.

**2. `next-dev-loop` skill'i `agent-browser` kurmayı söylüyor.** Doğrulandı: repo
`vercel-labs/agent-browser`, maintainer'ları arasında `vercel-release-bot` ve
`zeit-bot` var — yani **Vercel'in kendi paketi**, üçüncü parti değil. Yine de
**kurulu değil**, dolayısıyla skill'in tarayıcı yarısı çalışmıyor; `/_next/mcp`
yarısı `agent-browser` olmadan da çalışıyor. Skill'in dosyasında Playwright'a
referans yok.

## MCP onayı

Bir MCP sunucusu `.mcp.json`'a yazılmakla çalışmaya başlamıyor — Claude Code
onay istiyor. Bu kasıtlı ve atlatılmaması gereken bir şey: bir depo, klonlayan
kişinin ajanında kendi başına süreç başlatamamalı. `/mcp` ile onayla.

## Cursor

Cursor kopyaları yukarıdaki "Tek kaynak, dört ajan" tablosunda. Nasıl çağrılacağı: [`cursor.md`](cursor.md).
