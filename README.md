# AmbiFlux

Monitörün arkasındaki şerit, ekrandaki ışığı takip eder.

AmbiFlux ücretsiz bir ambilight’tır. Tarayıcı ekranı yakalar, her LED için rengi hesaplar ve ESP32-S3 üzerindeki WS2812B şeride seri porttan yollar. Kontrol panelindeki her özellik herkese açıktır. Lisans, hesap ve bulut profili yoktur.

## Hızlı başlangıç

Yerel:

```bash
npm install
cp .env.local.example .env.local
npm run dev
```

Panel `http://localhost:3000` adresindedir.

Sunucu:

```bash
npm install
cp .env.example .env
npm run build && npm start
```

İki örnek dosyanın değişken adları aynıdır. Node 26 gerekir.

Docker:

```bash
cp .env.example .env
docker compose up --build
```

Hostinger paneli, alan adı ve SSL adımları [docs/deploy-hostinger.md](docs/deploy-hostinger.md) içindedir. Genel Node ve Docker notları [docs/deploy.md](docs/deploy.md) içindedir.

## Öne çıkanlar

- Sayfa yakalaması gizli sekmede de sürer. Kareler bir Worker’da okunur. Sessiz, donmuş ve siyah kare panelde yeniden seçim ister.
- Chrome, Edge ve Firefox eklentisi arayüzsüzdür. Yalnız sayfa yolu yetmeyince arka planda yakalar. Yerel mesajlaşma yoktur.
- Web Serial ile 921600 baud Afx çerçevesi. Firmware alım tamponu bir kareyi ve `show()` penceresini birlikte tutar.
- Karanlık sahnede ara tonlar firmware’de 16 bit zamansal dither ile kalır. Şerit sırası GRB’dir.
- LED önizlemesi gerçek bir WebGPU aygıtı varsa onu kullanır, yoksa WebGL2, o da yoksa Canvas 2D.
- İsteğe bağlı içerik sınıfı kapalı gelir. Model dosyası yoksa küçük bir sezgisel çalışır.
- Profiller yalnız bu tarayıcının `localStorage` alanındadır.

## Mimari

Next.js 16 ve React 19 paneli HeroUI v3 ile çizer. Motor saf TypeScript’tir. Yakalama ve LED denetimi önce web’dedir. Eklenti son çaredir. Firmware ESP32-S3 içindir.

```mermaid
flowchart LR
  page[Web panel] --> engine[TypeScript engine]
  engine --> serial[Web Serial]
  serial --> esp[ESP32-S3 WS2812B]
  page -. son çare .-> ext[UI-less extension]
  ext --> serial
```

HTTP mantığı `lib/api/` içindedir. `app/**/route.ts` dosyaları ince adaptörlerdir. `npm test` 432 testi derlemeden çalıştırır.

## Ajan kuralları ve skill’ler

Tek kaynak `agents/` dizinidir. `npm run agents:sync` bunu Cursor, Antigravity ve bulut ajanlarına kopyalar. Kurulum [docs/agent-setup.md](docs/agent-setup.md) içindedir.

## Katkı

- [AGENTS.md](AGENTS.md) ajan yönergesi
- [DESIGN.md](DESIGN.md) panelin görünüşü
- [docs/](docs/) dağıtım, yakalama sınırları, güvenlik ve yol haritası
