# AmbiFlux

Monitör arkası, ekranı takip eden ambilight. 108 LED'lik WS2812B şerit, ESP32-S3
üzerinde seri protokol konuşan firmware, ekranı yakalayıp per-LED kare üreten
tarayıcı eklentisi, ve barındırılan bir kontrol düzlemi.

## Depo yapısı

Depo kökü **tek bir Next.js uygulaması.** Workspace yok, alt paket yok.

| Yol | Ne | Durum |
|---|---|---|
| `app/` | Route handler'lar (API) + kontrol paneli sayfası | **çalışıyor** |
| `lib/` | Lisans kriptosu, doğrulama, depolama, hız sınırı | **çalışıyor** |
| `lib/api/` | HTTP mantığı, framework'ten bağımsız | **çalışıyor** |
| `lib/engine/` | Motor: yerleşim, örnekleme, kenar, düzeltme, yumuşatma, dither, protokol, seri yazıcı — saf TypeScript, tarayıcı API'si yok | **çalışıyor**, testli |
| `lib/extension/` | Panel ile eklentinin ortak mesaj sözleşmesi | **çalışıyor** |
| `extension/` | Chrome eklentisi (MV3): yakalama + hat + seri port, offscreen document'ta | **derleniyor**, gerçek ekranda henüz ölçülmedi |
| `components/` | HeroUI v3 ekranları | **çalışıyor** |
| `supabase/migrations/` | Eski lisans şeması ve onu düşüren migration. Uygulama artık bağlanmaz | tarih |
| `test/` | 435 test, ağ ve veritabanı gerektirmez | **çalışıyor** |
| `docs/hyperion-port-plan.md` | Hyperion.NG'den ne, nasıl, neden aktarılıyor | plan |
| `docs/cursor.md` | Cursor kuralları, MCP sunucuları, skill'ler ve modlar | belge |
| `AmbiFluxNanoR4LampArray/` | Eski HID LampArray firmware'i | ESP32-S3'e yeniden yazılacak |

WinUI 3 masaüstü uygulaması **silindi** — Windows Dynamic Lighting kapsamdan
çıktı. Git geçmişinde duruyor (`fa622c5` ve öncesi).

## Yığın

**Next.js 16 · React 19 · HeroUI v3 · Tailwind 4 · Zod · Supabase (Postgres)**

Neden Next.js: aynı kod **hem Vercel'de hem Hostinger'da** çalışıyor. Önceki
Fastify + Vite kurulumu yalnız uzun ömürlü bir Node sürecinde çalışabiliyordu,
yani Vercel'e geçmek yeniden yazım olurdu.

**Vite yok.** Frontend'i Next derliyor (Next 16 kendi içinde Turbopack
kullanıyor), Tailwind'i de `@tailwindcss/vite` değil `@tailwindcss/postcss`
derliyor. Bu, Hostinger'ın `ERROR: No output directory found after build`
hatasının da çözümü: Vite çıktısı bir workspace içindeki `web/dist`'e düşüyordu,
Next ise kökte `.next/` üretiyor — host'un framework algılaması tam olarak bunu
arıyor.

### Mimarideki tek alışılmadık karar

HTTP mantığı `lib/api/`'de, route dosyalarında değil. `app/**/route.ts`
dosyalarının her biri üç satırlık bir adaptör: URL'i, runtime'ı ve method
eşlemesini tanımlıyor, sonra `lib/api`'yi çağırıyor.

Sebebi pratik: `lib/api` yalın web `Request`/`Response` kullanıyor, `next/server`
import etmiyor. Böylece **API testlerinin tamamı derleme olmadan, sunucu açmadan, port
kullanmadan** handler'ları doğrudan çağırıyor. Yan fayda: framework bir daha
değişirse mantık yerinde kalıyor.

## Hızlı başlangıç

Yerel:

```bash
npm install
cp .env.local.example .env.local
npm run dev          # http://localhost:3000
```

Node sunucusu:

```bash
npm install
cp .env.example .env
npm run build && npm start
```

Docker:

```bash
cp .env.example .env
docker compose up --build
```

```bash
npm test
npm run typecheck
```

Uygulama ücretsizdir. İmza anahtarı ve veritabanı yoktur. Profiller bu tarayıcıda
durur. Ayrıntı [`docs/deploy.md`](docs/deploy.md). Hostinger paneli:
[`docs/deploy-hostinger.md`](docs/deploy-hostinger.md).

## Motor: tarayıcı eklentisi

Ekranı takip eden kısım barındırılan sayfada değil, bir Chrome eklentisinde
çalışıyor. Sebebi tek monitör: sekme arka plana düşünce Chromium render'ı
durduruyor, oysa eklentinin **offscreen document**'ı hiç render edilmiyor,
dolayısıyla hiç kısıtlanmıyor. Ölçümü ve alternatiflerin neden kaybettiği
`docs/hyperion-port-plan.md` §2'de.

```bash
npm run typecheck:extension   # DOM + chrome + Web Serial tipleriyle
npm run build:extension       # esbuild → extension/dist
```

Sonra Chrome'da `chrome://extensions` → **Geliştirici modu** → **Paketlenmemiş
öğe yükle** → `extension/dist`. Manifest'teki `key` sayesinde eklenti kimliği
her makinede aynıdır (`data/extension.ts`), panel onu bu kimlikle bulur.

Kullanım, eklenti simgesinden:

1. **Seri portu eşleştir** — Web Serial izni bir kullanıcı hareketi ister; bu
   yüzden popup'tan verilir, motor portu `getPorts()` ile devralır.
2. **Yakalamayı başlat** — ekran seçici de aynı sebeple popup'ta. Seçim Chrome
   oturumu boyunca geçerlidir; kalıcı yapılamaz, bu bir tarayıcı sınırıdır.

Port eşleşmemişse motor **cihazsız (loopback) modda** çalışır: kareler
üretilir, firmware'in kullanacağı referans ayrıştırıcıdan geçirilir ve sayılır.
Yani hat, kart gelmeden bugün ölçülebilir. Paneldeki **Cihaz** kartı eklentiden
saniyede bir okur: teslim edilen FPS, varış p50/p99, dört ayrı düşme sayacı.

İki kısıt tarayıcıdan geliyor ve mühendislikle çözülmüyor: ekran seçimi oturum
başına bir kez sorulur, ve DRM korumalı içerik (Netflix, Prime, Disney+) siyah
yakalanır.

Motorun saf kısımları (`lib/engine/`) tarayıcı API'si kullanmaz ve `node --test`
ile koşar; eklenti onları esbuild ile paketler. Hangi Hyperion.NG algoritmasının
nasıl ve hangi kusuru dışarıda bırakılarak aktarıldığı her modülün başındadır.

## API

| Uç nokta | Ne yapar |
|---|---|
| `GET /healthz` | Canlılık |
| `GET /readyz` | Hazırlık. Yapılandırmayı kontrol eder; veritabanı yoktur |
| `GET /v1/version` | Sürüm |
| `GET /v1/updates/manifest` | Motor ve firmware sürüm bilgisi |
| `* /v1/*` (eşleşmeyen) | JSON 404 — API istemcisi HTML hata sayfası almamalı |

Uygulama ücretsizdir. Lisans, koltuk ve sunucu profili yoktur. Eski bir
Supabase kurduysanız `supabase/migrations/20261206000004_drop_licensing.sql`
dosyasını bir kez uygulayın; tabloları ve `claim_activation` /
`record_activation` fonksiyonlarını düşürür.

## Dağıtım

Bkz. [`docs/deploy.md`](docs/deploy.md).

## Cursor

Ajanın bu depoda gördüğü kurallar, MCP sunucuları ve skill'ler:
[`docs/cursor.md`](docs/cursor.md).

## Lisans

Apache-2.0, bkz. `LICENSE.txt`.
