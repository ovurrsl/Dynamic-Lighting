# Yol haritası

Bu belge AmbiFlux için **yönetici plandır**. Ajanlar (Antigravity, Cursor, bulut ajanları) ve insanlar işi buradaki sıraya göre seçer. Bir talimat dosyası veya issue bu belgeyle çelişirse bu belge geçerlidir; çelişki issue’da raporlanır.

- Son güncelleme: 7 Aralık 2026 (Europe/Istanbul), PC-odaklı R1–R3 güncellemesi.
- Kodda henüz bağlı olmayan ama silinmeyen parça: `lib/engine/dither.ts` (`TODO(roadmap):` 8-bit Adalight dither, `P2.2`) ve `extension/src/firefox-background.ts` (Firefox arka plan yakalama yok).

## Nasıl okunur

- **Öncelik:** P0 = şimdi, P1 = sonra, P2 = daha sonra, P3 = fikir / önce ölç.
- **Efor:** S ≤ 1 gün, M = 2–5 gün, L = 1–2 hafta veya daha fazla.
- **Kaynak etiketleri:** `PR14-N` = PR #14 madde N (1–19), `YH-eski` = bu dosyanın önceki hâli, `İnceleme` = 6 Aralık kod incelemesi, `AçıkKaynak` = açık kaynak araştırması, `WebGPU` = WebGPU/WebGL araştırması, `Resul, 7 Ara 2026` = sahibin o günkü isteği, `PC-odaklı` = masaüstü PC kapsamı.
- Her madde: **Hedef**, **Neden**, **Kabul / test**, **Efor**. “Bugün” satırı yalnız depoda doğrulanmış durumu yazar; ölçülmemiş donanım metrikleri her zaman **ölçülmedi** kalır.

## Değişmez kararlar

Bu kararlar her maddede geçerlidir. Bir madde bunlarla çelişiyorsa madde yanlıştır.

1. **Web önce.** Birincil çözüm her zaman web uygulamasının kendisidir. Tarayıcı eklentisi son çaredir; yalnız bir eklenti API’si gerçekten zorunluysa kullanılır.
2. **Eklenti arayüzsüzdür.** Popup, options sayfası, sidebar / side panel yok. Native messaging yok. (`test/extension-targets.test.ts` bu anahtarları yasaklar.)
3. **Tepsi uygulaması yok.** Windows tepsi uygulaması, Electron/Tauri kabuğu ve yerel yardımcı reddedilmiştir; geri getirilmez.
4. **HDMI ayrı bir üründür.** Bu depoda yalnız onunla paylaşılacak altyapı (`lib/engine/`, `FrameSource`, `Afx` protokolü, test vektörleri) yaşayabilir; HDMI yakalama kodu, kart desteği veya arayüzü buraya girmez.
5. **Barındırıcıdan bağımsız.** Uygulama koduna Vercel’e veya Hostinger’e özel ayar, adres veya kod yolu yazılmaz. Barındırma kökenleri derlemede `AMBIFLUX_EXTENSION_ORIGINS` ortam değişkeninden gelir; proxy / istemci IP ayarı `CLIENT_IP_HEADER` ve `CLIENT_IP_HOPS` ile yapılır.
6. **Sır yok.** Depoya sır, anahtar veya dolu `.env` girmez; örnek dosyalarda yalnız değişken adları durur.
7. **Lisans ve Supabase yok.** Uygulama ücretsizdir; lisans, hesap ve veritabanı kodu eklenmez, geri getirilmez. Profiller tarayıcının `localStorage` alanındadır ve JSON dosyası olarak dışa/içe aktarılabilir.
8. **HeroUI arayüz kitidir.** Panel HeroUI v3 (`@heroui/react`, `@heroui/styles`) ile çizilir; ayrı bir UI kiti veya HeroUI tema değişkenlerini ezen CSS eklenmez. Solid/Svelte/Preact geçişi yoktur (bkz. `docs/stack-alternatives.md`).
9. **Node 26 hedefi.** `package.json` `engines.node` `26.x`, `.nvmrc` `26`, Docker tabanı `node:26-bookworm-slim`.
10. **Masaüstü PC odağı (Chrome / Edge / Firefox).** Birincil çalışma ortamı masaüstü PC tarayıcılarıdır (Windows/macOS/Linux üzerinde Chrome 120+, Edge 120+, Firefox 121+ ve ESP32-S3 Web Serial). Tesla araç tarayıcısına özgü özellikler, Wi-Fi/WebSocket araç geçici çözümleri veya MCU2 çalışma kipleri kapsam dışındadır ve eklenmez.

## Bugünkü durum (depoda doğrulanan)

| Alan | Durum | Kanıt |
|---|---|---|
| Panel & Tema (`P1.5`) | Next.js 16.5, React 19.3, HeroUI 3.2.5; koyu varsayılan ilk boyama + `Koyu / Açık / Sistem` seçicisi (`localStorage` kalıcılığı) + HeroUI ham öğe/CSS kilidi | `app/layout.tsx`, `lib/theme.ts`, `components/ThemeSelector.tsx`, `test/ui-heroui-lock.test.ts` |
| Sayfa yakalama & Öncelik (`P1.9`, `P1.2`) | `getDisplayMedia` + Worker `MediaStreamTrackProcessor`; isteğe bağlı (opt-in) WebGPU `importExternalTexture` → WebGL2 → Canvas 2D yakalama (`lib/capture-gpu.ts`); `PriorityMuxer` ile sinyal kaybında arka plan rengi/kapatma ve statik masaüstü canlı tutma; tek yakalama sahipliği (`lib/capture-ownership.ts`); gerçek arka plan fps matrisi `ölçülmedi` | `lib/browser-capture.ts`, `lib/capture-frame-worker.ts`, `lib/capture-gpu.ts`, `lib/capture-health.ts`, `docs/capture-limits.md` |
| Efektler, Kırpma & Ses (`P2.5`, `P2.7`) | Yerleşik deterministik efektler (`Nefes`, `Sıcak beyaz`, `Gökkuşağı`, `Şömine`), `[0, 1]` ekran kırpma dikdörtgeni (`crop`) ve isteğe bağlı (opt-in) `AudioContext` FFT ses tepkisi | `lib/engine/effects.ts`, `lib/engine/sample.ts`, `lib/engine/audio.ts`, `lib/audio-capture.ts` |
| Yumuşatma & OKLab | `linear`, `decay`, `asymmetric`; isteğe bağlı (opt-in) algısal `OKLab/OKLCH` yumuşatma; tek hız sınırlayıcı `outputHz` | `lib/engine/smooth.ts`, `lib/engine/adjust.ts`, `test/engine-oklab-smooth.test.ts` |
| LED çıkışı & Firmware yükleyici | Web Serial 921600 baud `Afx` + tel süresine göre adımlama; tarayıcı içi `esptool-js` Web Serial `.bin` / aynı köken manifest yükleyici (`DeviceCard`); gerçek donanım flashı `ölçülmedi` | `lib/web-serial.ts`, `lib/engine/serial.ts`, `lib/firmware-flasher.ts`, `components/DeviceCard.tsx` |
| Çekirdek Sınırı & Protokol (`P2.1`) | `lib/engine/` DOM-bağımsızlık kilidi (ESLint + test), `FrameSource` sınırı ve bayt düzeyinde test vektörlü tek sayfalık `Afx` belirtimi | `eslint.config.mjs`, `lib/engine/frame-source.ts`, `docs/afx-protocol.md`, `test/engine-boundary.test.ts` |
| Ölçüm (`P1.1`) | `p50` / `p95` gecikme, kare aralığı `jitter` ve hedef çıkış hızı (`15–120 Hz`); gerçek donanımda 60 Hz `p95 < 50 ms` hedefi **ölçülmedi** | `lib/engine/stats.ts`, `lib/browser-capture.ts`, `components/LayoutCard.tsx` |
| Önizleme & Bütçe (`P1.4` PC) | Tek birleşik `Monitör ve canlı önizleme` kartı (`İç ekran`, `Üst üste`, `Duvar parıltısı`, `Yalnız LED`), WebGPU → WebGL2 → Canvas 2D; `visibilitychange` gizli sekme duraklatması; ilk yük gzip JS `<= 250 KiB` kilidi | `lib/preview-tier.ts`, `lib/preview-visibility.ts`, `components/LedColorPreview.tsx`, `test/bundle-budget.test.ts` |
| Eklenti | Chrome 120+/Edge/Firefox, arayüzsüz; localhost dışında yalnız `https://` kökenler kabul edilir (`*` reddedilir), izin gerekçeleri `agents/rules/extension.md` içinde | `extension/`, `lib/extension/external.ts`, `agents/rules/extension.md` |
| İçerik sınıfı & Sahne Uyarlama (`P1.10`, `P2.4+`) | `Kapalı / Otomatik (NPU) / Oyun / Film / Masaüstü`; `webnn-npu → wasm → sezgisel`; isteğe bağlı yerel ONNX 3/6-çıktılı sözleşme; altyazı/HUD maskeleme, akıllı letterbox ayrımı, kare içi flaş/strobe koruması; panelde canlı `npu-diagnostic-readout`; 285K NPU / RTX 5070 ölçümü **ölçülmedi** | `docs/content-model.md`, `lib/content-policy.ts`, `lib/content-onnx.ts`, `lib/engine/scene.ts`, `components/LayoutCard.tsx` |
| Profiller & Güncelleme (`P1.6`, `P2.6`) | `v2` şema sürümlü JSON içe/dışa aktarma (`v0/v1 → v2` göç); `data/updates.ts` sürümü `data/version.ts` (`0.1.0`) ile hizalı, `beta` kanalı kapalı | `lib/local-presets-io.ts`, `lib/file-picker.ts`, `data/updates.ts`, `test/local-presets.test.ts`, `test/version.test.ts` |
| Firmware | ESP32-S3, 1273 bayt RX tamponu, 16-bit zamansal dither, GRB (`arduino-cli` derlemesi ve donanım ölçümü açık) | `AmbiFluxSerialAfx/AmbiFluxSerialAfx.ino` |
| Güvenlik başlıkları & CORS | `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, nonce’lu katı **CSP** (`proxy.ts` + `lib/security-headers.ts`), isteğe bağlı **HSTS**; exact `CORS_ORIGINS` (`Vary: Origin`, `OPTIONS`) | `next.config.ts`, `proxy.ts`, `lib/security-headers.ts`, `lib/config.ts`, `lib/http.ts` |
| Tarayıcı E2E (`P1.7`) | Headless Chromium Playwright paketi (tema kalıcılığı, sahte `getDisplayMedia` + `navigator.serial` Afx/blackout akışı, JSON profil, efekt/NPU tanı) | `playwright.config.ts`, `e2e/ambiflux.spec.ts` |
| Node 26 doğrulaması (`P0.1`) | **Açık**: yerel doğrulamalar Node `v22.14.0` üzerinde çalıştı | `P0.1` |

---

## P0 — Şimdi

### P0.1 Node 26 üzerinde tam doğrulama
- **Kaynak:** PR14-16, issue #16 notu.
- **Durum:** Açık (yerel koşu Node `v22.14.0`).
- **Hedef:** Tüm kontrol zincirini gerçek Node 26.x üzerinde koşmak.
- **Kabul / test:** `node -v` 26.x; `npm ci`, `lint`, `typecheck`, `typecheck:extension`, `test`, `build:extension`, `build`, `agents:check`, `npm audit`, `test:e2e` hepsi geçer ve `EBADENGINE` uyarısı çıkmaz.
- **Efor:** S.

### P0.2 İçerik Güvenlik Politikası (CSP) ve HSTS — Yapıldı
- **Durum:** Yapıldı (`proxy.ts`, `lib/security-headers.ts`, `next.config.ts`).

### P0.3 CORS: exact köken listesi — Yapıldı
- **Durum:** Yapıldı (`lib/config.ts`, `lib/http.ts`, `app/**/route.ts`).

### P0.4 Eklenti kökenleri ve izin kapsamı sertleştirmesi — Yapıldı
- **Durum:** Yapıldı (`lib/extension/external.ts`, `agents/rules/extension.md`).

### P0.5 Bağımlılık denetimi rutini — Yapıldı (sürekli kontrol)
- **Durum:** `npm audit --omit=dev --audit-level=high` kontrol zincirinde aktif (`docs/security-report.md`).

### P0.6 Tesla yetenek tespiti ve dürüst panel — Kapsam dışı (mevcut koruma korunur)
- **Durum:** PC-odaklı kapsam gereği yeni Tesla çalışması yapılmaz; mevcut `lib/capabilities.ts` ve `test/capabilities.test.ts` korunur.

### P0.7 Yakalama sahipliği ve arka plan ölçümü — Kısmen yapıldı (donanım ölçümü açık)
- **Durum:** Tek yakalama sahipliği (`lib/capture-ownership.ts`) ve `docs/capture-limits.md` matrisi eklendi; Chrome/Edge/Firefox arka plan fps ölçümleri **ölçülmedi**.

---

## P1 — Sonra

### P1.1 LED senkronu: gecikme ölçümü, kare adımlama, yumuşatma ayarı — Kodlandı (gerçek donanım ölçümü açık)
- **Durum:** `lib/engine/stats.ts` (`p50`/`p95`/`jitter`), `lib/engine/serial.ts` (tel süresine adımlama) ve panel göstergeleri kodlandı. Gerçek donanımda 60 Hz kaynakta `p95 < 50 ms` ölçümü **ölçülmedi**.

### P1.2 WebGPU yakalama hızlandırma yolu (WebGL2 / Canvas 2D yedekli) — Yapıldı (opt-in; donanım ölçümü açık)
- **Kaynak:** WebGPU araştırması, PC-odaklı.
- **Durum:** Yapıldı (`lib/capture-gpu.ts`, `lib/capture-frame-worker.ts`, `lib/browser-capture.ts`, `test/capture-gpu.test.ts`). Varsayılan **kapalı** (opt-in); `importExternalTexture` → `copyTo`/`ImageBitmap` → WebGL2 → Canvas 2D basamakları, `device.lost` kurtarma ve ±1/255 CPU eşlik testi mevcut. Gerçek RTX 5070 CPU/gecikme karşılaştırması **ölçülmedi**.

### P1.3 Wi-Fi / WebSocket LED taşıması (Tesla/mobil için) — Kapsam dışı
- **Durum:** Masaüstü PC odağı (Değişmez Karar 10) gereği kapsam dışına çıkarıldı; Web Serial birincil LED yoludur.

### P1.4 Performans, gizli sekme duraklatma ve ilk yük JS bütçesi (PC-odaklı) — Yapıldı
- **Kaynak:** PR14-8, PC-odaklı.
- **Durum:** Yapıldı (`lib/preview-visibility.ts`, `components/LedColorPreview.tsx`, `test/preview-visibility.test.ts`, `test/bundle-budget.test.ts`). `document.hidden` iken `LedColorPreview` durur; `/` başlangıç gzip JS yükü `<= 250 KiB` kilidiyle ve `onnxruntime-web` / `esptool-js` / `zod` kök parça izolasyonuyla testlenir.

### P1.5 HeroUI uyumu ve Açık / Koyu / Sistem tema seçicisi — Yapıldı
- **Kaynak:** PR14-14, İnceleme.
- **Durum:** Yapıldı (`lib/theme.ts`, `components/ThemeSelector.tsx`, `app/layout.tsx`, `test/theme.test.ts`, `test/ui-heroui-lock.test.ts`). Koyu varsayılan ilk boyama korunur; ham `<button>/<input>/<select>/<textarea>` JSX ve palet sınıfları kilitle yasaklıdır.

### P1.6 Profil JSON içe/dışa aktarma ve şema sürümü (`v2`) — Yapıldı
- **Kaynak:** İnceleme, PR14-19.
- **Durum:** Yapıldı (`lib/local-presets-io.ts`, `lib/file-picker.ts`, `lib/schemas.ts`, `components/LocalPresetsCard.tsx`, `test/local-presets.test.ts`). `v0`/`v1` → `v2` göçü, Zod doğrulaması, toplu çakışma çözümü ve 50 profil sınırı testlidir.

### P1.7 Uçtan uca Playwright (Chromium) tarayıcı testi — Yapıldı
- **Kaynak:** İnceleme.
- **Durum:** Yapıldı (`playwright.config.ts`, `e2e/ambiflux.spec.ts`). Tema kalıcılığı, sahte `getDisplayMedia` + `navigator.serial` Afx kare & kapatma akışı, JSON profil kaydetme/aktarma ve efekt/NPU tanı kontrolü gerçek Chromium’da çalışır.

### P1.8 Firmware derlemesi ve test vektörleri — Açık (kod hazır, `arduino-cli` + donanım ölçümü açık)
- **Hedef:** `AmbiFluxSerialAfx.ino` derlemesini (`arduino-cli compile`) otomatikleştirmek ve bağlı ESP32-S3 üzerinde 108 LED × 921600 baud uzun akış ile Web Serial `esptool-js` yükleyicisini ölçmek (**ölçülmedi**). Tarayıcı içi `esptool-js` yükleyicisi (`lib/firmware-flasher.ts`, `components/DeviceCard.tsx`) kodlandı ve birim testli.

### P1.9 Sayfa yolunda `PriorityMuxer` ile sinyal kaybı / arka plan rengi — Yapıldı
- **Kaynak:** İnceleme, Hyperion planı.
- **Durum:** Yapıldı (`lib/engine/priority.ts`, `lib/browser-capture.ts`, `test/browser-capture.test.ts`). Statik masaüstü canlı tutma + gerçek sinyal kaybında arka plan rengine (`BACKGROUND`) veya kapatmaya (`OFF`) yumuşak geçiş çalışır.

### P1.10 NPU destekli içerik sınıfı uyarlama ve P2.4+ sahne korumaları — Kodlandı (285K NPU donanım ölçümü açık)
- **Kaynak:** Resul, 7 Ara 2026.
- **Durum:** `lib/content-policy.ts`, `lib/content-onnx.ts`, `lib/content-class.ts`, `lib/content-class-worker.ts`, `lib/engine/scene.ts` ve `components/LayoutCard.tsx` kodlandı (`webnn-npu → wasm → sezgisel`, opt-in WebGPU çıkarımı, altyazı/HUD maskeleme, akıllı letterbox ayrımı, kare içi flaş/strobe göz koruması ve panelde canlı `npu-diagnostic-readout`). Gerçek Core Ultra 9 285K NPU / RTX 5070 GPU donanım ölçümü **ölçülmedi**.

---

## P2 — Daha sonra

### P2.1 HDMI ürünü için ortak çekirdek — Yapıldı
- **Durum:** Yapıldı (`eslint.config.mjs`, `lib/engine/frame-source.ts`, `lib/browser-capture.ts`, `docs/afx-protocol.md`, `test/engine-boundary.test.ts`). `lib/engine/` DOM-bağımsızlığı lint ve testle kilitlendi.

### P2.2 8-bit Adalight dither — Açık (stok Adalight sürücüsü gelene kadar bekler)
- **Durum:** `lib/engine/dither.ts` testli (`TODO(roadmap)`), henüz aktif göndericiye bağlı değil.

### P2.3 WebNN üçüncü sağlayıcı — Taşındı (`P1.10`)

### P2.4 Gerçek içerik modeli (`/models/content.onnx`) — Açık (sözleşme hazır, model ağırlığı açık)
- **Durum:** 3-çıktılı ve 6-çıktılı / `'signals'` ONNX girdi-çıktı sözleşmesi (`float32[1, 3, 18, 32]`) `lib/content-onnx.ts` içinde hazır ve testli; açık lisanslı eğitilmiş `.onnx` ağırlık dosyası üretimi açık.

### P2.5 Kırpma / örnekleme dikdörtgeni ve yerleşik efektler — Yapıldı
- **Durum:** Yapıldı (`lib/engine/sample.ts`, `lib/engine/effects.ts`, `lib/engine/config.ts`, `components/LayoutCard.tsx`, `test/engine-effects.test.ts`, `test/engine-sample.test.ts`). Ayrıca isteğe bağlı `OKLab/OKLCH` algısal yumuşatma (`lib/engine/smooth.ts`, `test/engine-oklab-smooth.test.ts`) eklendi.

### P2.6 Güncelleme kanalı — Yapıldı
- **Durum:** Yapıldı (`data/updates.ts` `APP_VERSION` `0.1.0` ile hizalı, `beta` kapalı, `test/version.test.ts`).

### P2.7 Ses tepkisi (opt-in) — Yapıldı
- **Durum:** Yapıldı (`lib/engine/audio.ts`, `lib/audio-capture.ts`, `components/LayoutCard.tsx`, `test/engine-audio.test.ts`, `test/audio-capture.test.ts`). Varsayılan kapalı (opt-in); `PriorityMuxer` `AUDIO` yuvasına bağlı.

---

## P3 — Fikir / önce ölç

- **Document Picture-in-Picture görünür bağlam denemesi** (İnceleme): gizli sekme kısıtını hafifletebilir mi ölç; tepsi uygulaması yerine geçmez. Efor S.
- **Örnekleme ızgarasını içeriğe göre seçmek** (İnceleme): 128×72 dışına çıkmak ancak P1.1 ölçümleri gösterirse. Efor M.
- **Çok süreçli hız sınırı** (İnceleme): `lib/ratelimit.ts` süreç içi; çok süreçli barındırmada gerekirse. Efor M.
- **İsteğe bağlı CI** (Yeni): kontrol zincirini GitHub Actions’ta Node 26 ile koşmak (sahibin onayıyla). Efor S.

---

## Eksik veya zayıf bulunanlar (güncel açık liste)

| # | Bulgu | Neden önemli | Madde |
|---|---|---|---|
| 1 | Node 26 doğrulaması yapılmadı | Hedef `engines.node` `26.x`, yerel koşular `v22.14.0` üzerinde | `P0.1` |
| 2 | Gerçek arka plan yakalama fps matrisi ölçülmedi | Chrome/Edge/Firefox × görünür/gizli/küçültülmüş ölçümü eksik | `P0.7` (`docs/capture-limits.md`) |
| 3 | Gerçek donanım gecikme, GPU ve 285K NPU ölçümleri yok | 60 Hz `p95 < 50 ms`, RTX 5070 yükü ve WebNN NPU aktifliği **ölçülmedi** | `P1.1`, `P1.2`, `P1.10` |
| 4 | `arduino-cli` derlemesi ve gerçek ESP32-S3 donanım testi yok | Bağlı ESP32-S3 olmadan flasher ve 921600 baud bayt kaybı **ölçülmedi** | `P1.8` |
| 5 | Gerçek `/models/content.onnx` ağırlık dosyası yok | Model sözleşmesi hazır; dosya yokken `sezgisel` mod çalışıyor | `P2.4` |
| 6 | 8-bit stok Adalight dither bağlı değil | Yalnız `Afx` 16-bit firmware dither aktif | `P2.2` |

## PR #14 ve R1–R2 maddeleri: izlenebilirlik

| Madde | Konu | Durum | Kalan iş |
|---|---|---|---|
| PR14-1..3 | ESP32 RX 1273 bayt, 16-bit dither, GRB | Kodlandı (`AmbiFluxSerialAfx.ino`) | `arduino-cli` derleme + donanım ölçümü (`P1.8`, **ölçülmedi**) |
| PR14-4..6, 9, 15..19 | CORS, CSP/HSTS, eklenti kökeni, lisanssız yapı, Cursor/`agents/` | Yapıldı | Node 26 doğrulaması (`P0.1`) |
| P1.4 (PC), P1.5, P1.6 | `visibilitychange` + 250 KiB gzip kilidi, Tema seçici + HeroUI kilidi, JSON profil v2 | Yapıldı | Yok |
| P1.7, P1.9, P2.1 | Playwright E2E, Sayfa `PriorityMuxer`, `FrameSource` + `docs/afx-protocol.md` | Yapıldı | Yok |
| P2.5, P2.6, P2.7, OKLab | Efektler + kırpma, `updates.ts` sürüm hizası, opt-in ses tepkisi, opt-in OKLab | Yapıldı | Yok |
| P1.2, Flasher | Opt-in WebGPU yakalama (`importExternalTexture`), tarayıcı `esptool-js` yükleyici | Yapıldı | Gerçek RTX 5070 / ESP32-S3 donanım ölçümü (**ölçülmedi**) |
| P1.10, P2.4+ | Politika motoru, 3/6-çıktı ONNX sözleşmesi, altyazı/letterbox/flaş korumaları, `npu-diagnostic-readout` | Kodlandı | 285K NPU ölçümü (**ölçülmedi**); gerçek ağırlık (`P2.4`) |

## Reddedilen veya kapsam dışı

- **Tesla araç tarayıcısına özgü özellikler, Wi-Fi/WebSocket araç taşımaları ve MCU2 çalışma kipleri:** Değişmez Karar 10 (PC-odaklı kapsam; `P1.3` kapsam dışı).
- Yerel yardımcı (`Desktop Duplication` / `Windows.Graphics.Capture`) ve native messaging: Değişmez Karar 2–3.
- Electron / Tauri tepsi uygulaması: Değişmez Karar 3.
- ESP32’de HDMI yakalama: ayrı ürün, Değişmez Karar 4.
- Lisans, ödeme webhook’u, koltuk yönetimi, bulut profil eşitlemesi: Değişmez Karar 7.
- Solid / Svelte / Preact veya çatı değişimi: `docs/stack-alternatives.md`, Değişmez Karar 8.

## Ajanlar için çalışma kuralı

1. İşi P0’dan başlayarak sırayla al.
2. Her değişiklikten sonra tam kontrol zincirini koş: `npm run lint`, `npm run typecheck`, `npm run typecheck:extension`, `npm test`, `npm run build:extension`, `npm run build`, `npm run agents:check`, `npm run audit`, `npm run test:e2e`.
3. Force push yok. Ölçülmeyen donanım metriklerini asla "yapıldı" yazma; **ölçülmedi** de.
4. Madde bitince “Bugünkü durum” ve izlenebilirlik tablolarını güncelle.
