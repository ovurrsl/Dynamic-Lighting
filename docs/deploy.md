# Dağıtım

Uygulama sıradan bir Next.js 16 Node 26 sürecidir. Barındırıcıya özel dosya, başlık
veya çalışma zamanı yoktur. Ücretsizdir: imza anahtarı ve veritabanı gerekmez.

## Üç yol

Yerel:

```bash
npm install
cp .env.local.example .env.local
npm run dev
```

Node sunucusu (`next build` + `next start`):

```bash
npm install
cp .env.example .env
npm run build && npm start
```

`npm start` `NODE_ENV=production` kullanır. Sayısal ortam değişkenleri bozuksa
süreç açılışta listeyi yazar ve durur. Boş bir ortam da geçerlidir; varsayılanlar
`.env.example` ile aynıdır.

Docker:

```bash
cp .env.example .env
docker compose up --build
```

İmaj `output: 'standalone'` çıktısını kök olmayan kullanıcıyla çalıştırır.
Sağlık kontrolü `GET /healthz` üzerindedir. Compose ek servis açmaz.

## Ortam değişkenleri

Adlar `.env.example` ve `.env.local.example` içinde birebir aynıdır.

| Ad | Ne |
|---|---|
| `RATE_LIMIT_MAX` | Rota başına, adres başına istek tavanı |
| `RATE_LIMIT_WINDOW_MS` | Pencere, milisaniye |
| `CLIENT_IP_HEADER` | Güvenilen vekilin yazdığı başlık. Boşsa adres okunmaz |
| `CLIENT_IP_HOPS` | Sağdan kaç vekil güvenilir. `1` en yakın vekildir |
| `CORS_ORIGINS` | Virgülle ek origin. Boşsa same-origin |
| `AMBIFLUX_EXTENSION_ORIGINS` | Eklenti derlemesine eklenecek panel kökenleri. Boşsa yalnız localhost:3000 |
| `NEXT_PUBLIC_SITE_URL` | Sitemap ve ajan keşfi. Boşsa `http://localhost:3000` |
| `LOG_LEVEL` | `debug` veya `info` |

`NEXT_PUBLIC_` ile gizli bir ad kullanmayın. Yapılandırma bunu reddeder.

İstemci adresi kodda bir barındırıcıya bağlanmaz. Vekil hangi başlığı yazıyorsa
onu `CLIENT_IP_HEADER` yapın. Tek vekil `x-forwarded-for` ve `CLIENT_IP_HOPS=1`
ile sağdaki adresi bırakır; soldaki değeri istemci yazabilir.

## Kontrol

```bash
curl http://127.0.0.1:3000/healthz
curl http://127.0.0.1:3000/readyz
curl http://127.0.0.1:3000/v1/version
```

Hazırlık `{"status":"ok"}` ya da `{"status":"misconfigured","problems":[...]}` döner.

Hostinger paneli için adımlar: [`docs/deploy-hostinger.md`](deploy-hostinger.md).
