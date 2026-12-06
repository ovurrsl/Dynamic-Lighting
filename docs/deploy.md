# Dağıtım

Depo kökü tek bir Next.js uygulaması, ve aynı kod iki hedefte de çalışıyor.
**Birincil hedef Vercel.**

## Vercel (birincil)

Git entegrasyonu ile bağlanıyor, yani **her push otomatik deploy.** `master`'a
giden push üretime, diğer dallar preview deployment'a gidiyor.

| Ayar | Değer |
|---|---|
| Framework preset | Next.js (otomatik algılanıyor) |
| Install command | `npm install` (varsayılan) |
| Build command | `next build` (varsayılan) |
| Output | `.next` (varsayılan) |
| Root directory | `/` |

Hiçbirini elle ayarlamak gerekmiyor — `next.config.ts` kasten minimal, tam da bu
yüzden.

### Ortam değişkenleri

Project → Settings → Environment Variables:

Uygulama ücretsizdir. `LICENCE_SIGNING_KEY`, `SUPABASE_URL` ve servis rolü
anahtarı artık okunmaz. İstersen hız sınırı için `RATE_LIMIT_MAX` ve
`RATE_LIMIT_WINDOW_MS` koy. Ayrıntı `.env.example`.

**`NEXT_PUBLIC_` ön ekiyle gizli bir ad kullanma.** Next o ön eki tarayıcı
paketine gömer. `lib/config.ts` bunu yakalayıp hazırlığı 503 yapar.

### Ticari kullanım: Hobby planı yetmiyor

Vercel'in kendi [fair use](https://vercel.com/docs/limits/fair-use-guidelines)
sayfasından, birebir:

> **Hobby teams** are restricted to non-commercial personal use only. All
> commercial usage of the platform requires either a Pro or Enterprise plan.

Tanım geniş — *"Advertising the sale of a product or service"* bile ticari
sayılıyor. AmbiFlux'ın indirme/satış sayfası bunu yapıyor, yani **Pro gerekiyor.**
Bu teknik bir kısıt değil, sözleşme kısıtı; ihlal edilirse hesap askıya alınıyor.

### Soğuk başlatma

Vercel'de statik panel CDN'den geliyor, yani arka uç uykuda olsa bile arayüz
anında açılıyor. Fonksiyon soğuk başlatması yalnız API çağrısını etkiliyor.

Bu, Hostinger'a göre gerçek bir iyileşme: orada tüm Node süreci uyanana kadar
HTML dahil tek bayt çıkmıyor.

## Hostinger (alternatif)

Next.js Hostinger'ın desteklediği listede, hem frontend hem backend tarafında.

| Alan | Değer |
|---|---|
| Root directory | `/` |
| Node version | 22 |
| Install command | `npm ci` |
| Build command | `npm run build` |
| Start command | `npm start` |

Ortam değişkenleri Vercel ile aynı.

**Daha önce burada patlamıştı ve sebebi yapısaldı.** Fastify + Vite kurulumunda
build şu hatayla düşüyordu:

```
ERROR: No output directory found after build
```

Vite çıktısı bir npm workspace'inin içindeki `web/dist`'e iniyordu; host'un
framework algılaması ise kökte bir çıktı dizini arıyor ve bulamıyordu. Next kökte
`.next/` üretiyor. Bu yüzden depo tek bir kök seviye Next projesi, workspace
değil — tercih değil, gereklilik.

Bilinmesi gereken üç Hostinger davranışı:

1. **Süreç boşta durduruluyor.** Bu yüzden mimaride kalıcı bağlantı yok; tüm uç
   noktalar istek/yanıt. `NODE_ENV=production` ile `STORAGE=memory` birlikte
   verilirse uygulama açılmayı **reddediyor** — kasıtlı koruma, çünkü süreç
   durduğunda tüm aktivasyonlar ve profiller silinirdi.
2. **TLS önde sonlanıyor.** İstemci adresi `CLIENT_IP_HEADER` ile seçilir
   (varsayılan `x-forwarded-for`) ve `CLIENT_IP_HOPS` sağdan sayılır. Kod belirli
   bir barındırıcının başlığını tanımaz. Başlık boşsa hız sınırı herkesi
   `unknown` kovasında birleştirir.
3. **Ücretsiz SSL var ve gerekli.** Tarayıcı tarafındaki Web Serial ve
   `getDisplayMedia` **secure context** şart koşuyor.

## Veritabanı

Uygulama veritabanı kullanmaz. Eski bir Supabase projesinde lisans tabloları
duruyorsa `supabase/migrations/20261206000004_drop_licensing.sql` dosyasını SQL
editöründe bir kez çalıştır. Bu, `licences`, `activations`, `presets` tablolarını
ve `claim_activation` / `record_activation` fonksiyonlarını düşürür. Eski
migration dosyalarına dokunma.

## Doğrulama

```bash
curl https://<alan-adın>/healthz            # süreç ayakta mı
curl https://<alan-adın>/readyz             # yapılandırma sağlam mı
curl https://<alan-adın>/v1/version         # sürüm
curl https://<alan-adın>/v1/nope            # JSON 404 dönmeli, HTML değil
```

`/readyz` üç farklı şey söyleyebiliyor ve ayrımı önemli:

| Yanıt | Anlamı |
|---|---|
| `{"status":"ok"}` | Her şey yerinde |
| `{"status":"misconfigured","problems":[...]}` | Ortam değişkeni yanlış — hangisi olduğunu söylüyor |

Bu ayrım Fastify'dan gelen bir şeyin yerini alıyor: orada yanlış yapılandırılmış
uygulama açılmayı reddediyordu ve operatör bunu açılış log'unda görüyordu.
Serverless'te açılış anı yok, yani bu olmadan eksik bir ortam değişkeninin tek
belirtisi okunacak hiçbir şey olmayan 500'ler olurdu.

Ölçülen davranış: geçerli yapılandırma ama erişilemez veritabanı ile uygulama
açılıyor, `/` paneli sunuyor, `/healthz` ve `/v1/version` 200 dönüyor, `/readyz`
`degraded` bildiriyor. Yanlış yapılandırılmış bir veritabanı siteyi düşürmüyor.
