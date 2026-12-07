# Yol haritası

Bu belge AmbiFlux için **yönetici plandır**. Ajanlar (Antigravity, Cursor, bulut ajanları) ve insanlar işi buradaki sıraya göre seçer. Bir talimat dosyası veya issue bu belgeyle çelişirse bu belge geçerlidir; çelişki issue’da raporlanır.

- Son güncelleme: 7 Aralık 2026 (Europe/Istanbul), dal `cursor/review-fixes-c4a8` (PR #14). P1.10, NPU çıkarımının GPU’yu yüklememesi için netleştirildi.
- Kodda henüz bağlı olmayan ama silinmeyen parçalar `TODO(roadmap):` ile işaretlidir. Bugün iki yer var: `lib/engine/dither.ts` (8-bit dither) ve `extension/src/firefox-background.ts` (Firefox arka plan yakalama yok). `lib/config.ts` CORS kararı P0.3’te uygulandı.

## Nasıl okunur

- **Öncelik:** P0 = şimdi (PR #14 birleşmeden önce veya hemen ardından), P1 = sonra, P2 = daha sonra, P3 = fikir / önce ölç.
- **Efor:** S ≤ 1 gün, M = 2–5 gün, L = 1–2 hafta veya daha fazla.
- **Kaynak etiketleri:** `PR14-N` = PR #14 madde N (1–19), `YH-eski` = bu dosyanın önceki hâli, `İnceleme` = 6 Aralık kod incelemesi, `AçıkKaynak` = açık kaynak araştırması, `WebGPU` = WebGPU/WebGL araştırması, `Tesla` = Tesla tarayıcı kısıtları araştırması, `Resul, 7 Ara 2026` = sahibin o günkü isteği, `Yeni` = bu revizyonda eklendi.
- Her madde: **Hedef**, **Neden**, **Kabul / test**, **Efor**. “Bugün” satırı yalnız depoda doğrulanmış durumu yazar.

## Değişmez kararlar

Bu kararlar her maddede geçerlidir. Bir madde bunlarla çelişiyorsa madde yanlıştır.

1. **Web önce.** Birincil çözüm her zaman web uygulamasının kendisidir. Tarayıcı eklentisi son çaredir; yalnız bir eklenti API’si gerçekten zorunluysa kullanılır.
2. **Eklenti arayüzsüzdür.** Popup, options sayfası, sidebar / side panel yok. Native messaging yok. (`test/extension-targets.test.ts` bu anahtarları yasaklar.)
3. **Tepsi uygulaması yok.** Windows tepsi uygulaması, Electron/Tauri kabuğu ve yerel yardımcı reddedilmiştir; geri getirilmez.
4. **HDMI ayrı bir üründür.** Bu depoda yalnız onunla paylaşılacak altyapı (saf motor, protokol, test vektörleri) yaşayabilir; HDMI yakalama kodu, kart desteği veya arayüzü buraya girmez.
5. **Barındırıcıdan bağımsız.** Uygulama koduna Vercel’e veya Hostinger’e özel ayar, adres veya kod yolu yazılmaz. Barındırma kökenleri derlemede `AMBIFLUX_EXTENSION_ORIGINS` ortam değişkeninden gelir; proxy / istemci IP ayarı `CLIENT_IP_HEADER` ve `CLIENT_IP_HOPS` ile yapılır.
6. **Sır yok.** Depoya sır, anahtar veya dolu `.env` girmez; örnek dosyalarda yalnız değişken adları durur.
7. **Lisans ve Supabase yok.** Uygulama ücretsizdir; lisans, hesap ve veritabanı kodu eklenmez, geri getirilmez. Profiller tarayıcının `localStorage` alanındadır.
8. **HeroUI arayüz kitidir.** Panel HeroUI v3 (`@heroui/react`, `@heroui/styles`) ile çizilir; ayrı bir UI kiti veya HeroUI tema değişkenlerini ezen CSS eklenmez. Solid/Svelte/Preact geçişi yoktur (bkz. `docs/stack-alternatives.md`).
9. **Node 26 hedefi.** `package.json` `engines.node` `26.x`, `.nvmrc` `26`, Docker tabanı `node:26-bookworm-slim`.
10. **Tesla araç tarayıcısı ana hedeflerden biridir.** Gömülü Chromium’un sürümü (2026.20’de Chromium 140, 2026.26+ raporlarında 148), bellek ve GPU sınırları (MCU2’de ağır sayfa tarayıcıyı düşürebiliyor) ve eksik API’ler (Web Serial, USB, Bluetooth yok) her özellikte gözetilir. Özellikler tespitle açılır, sürüm varsayımıyla değil.

## Bugünkü durum (depoda doğrulanan)

| Alan | Durum | Kanıt |
|---|---|---|
| Panel | Next.js 16.5, React 19.3, HeroUI 3.2.5 | `package.json` |
| Sayfa yakalama | `getDisplayMedia` + Worker içinde `MediaStreamTrackProcessor`, 128×72 Canvas 2D örnekleme; mute / donmuş / siyah kare yeniden seçim ister; **tek yakalama sahipliği** (`lib/capture-ownership.ts`) eklendi; gerçek arka plan fps matrisi `docs/capture-limits.md` içinde (`ölçülmedi`) | `lib/browser-capture.ts`, `lib/capture-frame-worker.ts`, `lib/capture-health.ts`, `lib/capture-ownership.ts`, `docs/capture-limits.md` |
| LED çıkışı | Web Serial, 921600 baud Afx; yazıcı tel süresine göre adımlar | `lib/web-serial.ts`, `lib/engine/serial.ts` |
| Yumuşatma | `linear`, `decay`, `asymmetric`; tek hız sınırlayıcı `outputHz` | `lib/engine/smooth.ts` |
| Ölçüm | `p50` / `p95` gecikme, kare aralığı `jitter` ve hedef çıkış hızı (`15–120 Hz`) izleme eklendi; gerçek donanımda 60 Hz `p95 < 50 ms` hedefi **ölçülmedi** | `lib/engine/stats.ts`, `lib/browser-capture.ts`, `components/LayoutCard.tsx` |
| Önizleme | Tek birleşik `Monitör ve canlı önizleme` kartı (`İç ekran`, `Üst üste`, `Duvar parıltısı`, `Yalnız LED` + `Kablo sırası`), WebGPU → WebGL2 → Canvas 2D | `lib/preview-tier.ts`, `components/LedColorPreview.tsx`, `components/LiveScreenVideo.tsx`, `components/LayoutCard.tsx` |
| Eklenti | Chrome 120+/Edge/Firefox, arayüzsüz; localhost dışında yalnız `https://` kökenler kabul edilir (`*` reddedilir), izin gerekçeleri `agents/rules/extension.md` içinde | `extension/`, `lib/extension/external.ts`, `agents/rules/extension.md` |
| İçerik sınıfı | `Kapalı / Otomatik (NPU) / Oyun / Film / Masaüstü` seçicisi (`lib/content-policy.ts`); WebNN `deviceType: 'npu'` → WASM/sezgisel (WebGPU yalnız opt-in); 285K NPU donanım ölçümü **ölçülmedi** | `docs/content-model.md`, `lib/content-policy.ts`, `lib/content-onnx.ts`, `lib/content-class-worker.ts` |
| Firmware | ESP32-S3, 1273 bayt RX tamponu, 16-bit zamansal dither, GRB | `AmbiFluxSerialAfx/AmbiFluxSerialAfx.ino` |
| Güvenlik başlıkları | `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, nonce’lu katı **CSP** (`proxy.ts` + `lib/security-headers.ts`) ve isteğe bağlı **HSTS** (`SECURITY_HSTS=1`) | `next.config.ts`, `proxy.ts`, `lib/security-headers.ts` |
| CORS | Uygulandı: `CORS_ORIGINS` exact liste olarak API yanıtlarında (`Vary: Origin`) ve `OPTIONS` ön uçuşunda uygulanıyor; boş liste same-origin kalır, `*` reddedilir | `lib/config.ts`, `lib/http.ts`, `app/**/route.ts` |
| Wi-Fi / WebSocket taşıma | **Yok** | kodda `WebSocket` geçmiyor |
| Tesla’ya özel kod | Yapıldı (`lib/capabilities.ts`: Tesla/QtCarBrowser UA, Chrome ana sürümü, API/WebGPU tespiti, HeroUI dokunmatik/dürüst uyarılar); araç içi donanım ölçümü **ölçülmedi** | `lib/capabilities.ts`, `test/capabilities.test.ts` |
| Testler | 450/450 geçti (yerel Node 22.14) | `npm test` |
| Node 26 doğrulaması | **Açık**: son tam koşu Node 22.14 üzerinde `EBADENGINE` uyarısıyla yapıldı | `P0.1` |

---

## P0 — Şimdi

### P0.1 Node 26 üzerinde tam doğrulama
- **Kaynak:** PR14-16, issue #16 notu.
- **Hedef:** Tüm kontrol zincirini gerçek Node 26.x üzerinde koşmak ve sonucu PR #14’e yazmak.
- **Neden:** Hedef Node 26, ama son koşu Node 22.14 üzerinde. `--experimental-strip-types` ve `node:test` davranışı sürümler arasında değişiyor.
- **Kabul / test:** `node -v` 26.x; `npm ci`, `lint`, `typecheck`, `typecheck:extension`, `test`, `build:extension`, `build`, `agents:check`, `npm audit` hepsi geçer ve `EBADENGINE` uyarısı çıkmaz. `docker build` mümkünse koşulur. Sonuç tablosu PR #14’e yorum olarak eklenir. İsteğe bağlı: `.npmrc` içine `engine-strict=true` (yanlış Node’da kurulum dursun).
- **Efor:** S.

### P0.2 İçerik Güvenlik Politikası (CSP) ve HSTS
- **Kaynak:** İnceleme (Güvenlik: “CSP ve HSTS yok”), Yeni.
- **Hedef:** Tüm sayfalara katı bir CSP; HSTS yalnız açıkça istendiğinde.
- **Neden:** Panel ekran görüntüsü işleyen ve seri porta yazan bir sayfa; bir XSS ekran içeriğini sızdırabilir veya LED’leri ele geçirebilir. Bugün üç başlık var, CSP yok.
- **Kabul / test:** `next.config.ts` veya `proxy.ts` CSP yazar: `default-src 'self'`, `script-src 'self'` (+ Next için nonce), `worker-src 'self' blob:`, `connect-src 'self'`, `img-src 'self' data: blob:`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`; içerik sınıfı açıkken gereken `'wasm-unsafe-eval'` belgelenir. HSTS bir ortam değişkeniyle (ör. `SECURITY_HSTS=1`) açılır; barındırıcı adı geçmez. Yeni test başlıkların varlığını ve değerini denetler. Panel, Worker yakalama, WebGPU önizleme ve ONNX bayrağı açıkken tarayıcı konsolunda CSP ihlali yoktur.
- **Efor:** M.

### P0.3 CORS: ya uygula ya kaldır
- **Kaynak:** YH-eski “CORS başlıkları”, İnceleme, `lib/config.ts` `TODO(roadmap)`.
- **Hedef:** `CORS_ORIGINS` gerçekten çalışsın veya tamamen kalksın; yarım durum kalmasın.
- **Neden:** Belgelenmiş ama etkisiz bir güvenlik ayarı yanlış güven verir.
- **Kabul / test:** Uygulanırsa: istek `Origin` listedeyse `Access-Control-Allow-Origin: <origin>` ve `Vary: Origin` yazılır, `*` asla yazılmaz, boş liste same-origin kalır, `OPTIONS` ön uçuşu yanıtlanır; testler izinli, izinsiz ve boş liste durumlarını kapsar. Kaldırılırsa: değişken `.env*.example`, `lib/config.ts`, belgeler ve `TODO(roadmap)` yorumundan silinir. Karar bu dosyada kayda geçer.
- **Efor:** S.

### P0.4 Eklenti kökenleri ve izin kapsamı sertleştirmesi
- **Kaynak:** PR14-6, `docs/antigravity-instructions.md` madde 3, Yeni.
- **Hedef:** `AMBIFLUX_EXTENSION_ORIGINS` yalnız güvenli kökenleri kabul etsin; manifest izinleri en küçük kümede kalsın.
- **Neden:** Bugün ayrıştırıcı `http://` kökenleri de kabul ediyor (`lib/extension/external.ts`); localhost dışındaki düz HTTP köken, ağdaki biri tarafından taklit edilebilir. Ayrıca `minimum_chrome_version` 116 iken `browserslist` Chrome 120 diyor.
- **Kabul / test:** Localhost/127.0.0.1:3000 dışındaki kökenlerde yalnız `https://` kabul edilir; joker (`*`) reddedilir; test eklenir. Her manifestteki her izin (`offscreen`, `desktopCapture`, `storage`) için gerekçe `agents/rules/extension.md` veya belgeye yazılır; yeni izin eklemek bu listeyi güncellemeyi gerektirir. `minimum_chrome_version` ile `browserslist` hizalanır. Yasaklı anahtar testi (`extension-targets`) yerinde kalır.
- **Efor:** S.

### P0.5 Bağımlılık denetimi rutini
- **Kaynak:** PR14-16, `docs/security-report.md`, Yeni.
- **Hedef:** `npm audit` ve sürüm tutma kararları her PR’da görünür olsun.
- **Neden:** Bugün 0 açık var, ama `@heroui/react` 3.2.8 (ERESOLVE) ve TypeScript 7 (typescript-eslint uyumsuz) bilinçli olarak tutuluyor; bu kararların ne zaman açılacağı izlenmiyor.
- **Kabul / test:** Kontrol zincirine `npm audit --omit=dev` (yüksek ve kritikte başarısız) eklenir; `docs/security-report.md` her yükseltmede tarih, önce/sonra tablosu ve tutulan sürümlerin yeniden deneme koşuluyla güncellenir. Lockfile her zaman commit edilir. Yeni bağımlılık eklemeden önce lisansı (Apache-2.0 ile uyumlu) ve bakım durumu not edilir.
- **Efor:** S.

### P0.6 Tesla yetenek tespiti ve dürüst panel
- **Kaynak:** Tesla, AçıkKaynak (“araç tarayıcısında Web Serial, Bluetooth, USB yok”), Yeni.
- **Hedef:** Panel, çalıştığı tarayıcının neyi yapabildiğini tespit edip açıkça söylesin; Tesla’da çalışmayan bir akış başlatmasın.
- **Neden:** Tesla ana hedef, ama kodda Tesla’ya dair hiçbir şey yok. Web Serial araçta yok; `getDisplayMedia` araçta doğrulanmadı. Kullanıcı bugün sessizce başarısız olur.
- **Kabul / test:** Saf bir `lib/capabilities.ts`: `Tesla/` veya `QtCarBrowser` UA tespiti, `Chrome/` jetonundan ana sürüm, `navigator.userAgentData` varsa onunla; Web Serial, `getDisplayMedia`, `MediaStreamTrackProcessor`, WebGPU (gerçek adaptör + cihaz), WebGL2, `OffscreenCanvas` tespiti. Birim testleri gerçek Tesla UA örnekleriyle (Chromium 140 ve 148) yapılır. Panel HeroUI bileşenleriyle desteklenmeyen yolu gizler veya nedenini yazar. Tesla’da dokunmatik varsayılır: hover menü yok, büyük dokunma alanı. Ölçülmemiş her satır belgede “ölçülmedi” diye kalır.
- **Efor:** M.

### P0.7 Yakalama sahipliği ve arka plan ölçümü
- **Kaynak:** PR14-11, PR14-12, İnceleme (“Tek yakalama sahibi”, “Arka plan ölçümü”).
- **Hedef:** Aynı anda yalnız bir yol (sayfa veya eklenti) LED’e yazsın; sayfa+Worker yolunun gizli sekmede gerçekten sürdüğü ölçülsün.
- **Neden:** README eklentinin gerçek ekranda henüz ölçülmediğini söylüyor; Worker yolunun gizli sekme, küçültülmüş pencere ve kaynak türüne göre davranışı ölçülmedi. İki yazar aynı porta yazarsa titreme olur.
- **Kabul / test:** Panel eklenti çalışırken sayfa yakalamasını başlatmaz (veya tersi); bunu kanıtlayan birim testi. Elle ölçüm tablosu `docs/capture-limits.md` içine: Chrome/Edge/Firefox × görünür/gizli sekme/küçültülmüş × monitör/pencere/sekme kaynağı, ölçülen çıkış fps’i. Eklentiye yalnız ölçüm sayfanın yetmediğini gösterirse geçilir.
- **Efor:** M.

---

## P1 — Sonra

### P1.1 LED senkronu: gecikme ölçümü, kare adımlama, yumuşatma ayarı
- **Kaynak:** Yeni; dayanak `lib/engine/smooth.ts`, `lib/engine/serial.ts`, `lib/engine/stats.ts`, Hyperion aktarım planı §10.
- **Hedef:** Ekrandaki değişim ile LED’in değişmesi arasındaki süreyi ölçmek, düşürmek ve panelde göstermek.
- **Neden:** Bugün yalnız fps sayılıyor. Uçtan uca gecikme, kare titremesi (jitter) ve düşen kare görünmüyor; yumuşatma ayarı da bu yüzden sezgiyle yapılıyor.
- **Kabul / test:**
  - Her karede `VideoFrame.timestamp` (veya yakalama zamanı) → örnekleme → yumuşatıcı çıkışı → seri `write()` tamamlanması zamanları tutulur; panel p50/p95 gecikme ve jitter gösterir.
  - Kare adımlama: yazıcı tel süresi + `REFERENCE_STRIP_SHOW_MS` penceresinden hızlı kare göndermez; kuyruk birikirse en eskiyi atar (en yeni kare kazanır). Bunu sahte saatli birim testi kanıtlar.
  - İsteğe bağlı firmware yankısı: Afx’e küçük bir sıra numarası / ACK; host RTT ölçer. Protokol değişikliği `lib/engine/protocol.ts` ve firmware’de aynı anda, test vektörüyle yapılır.
  - Yumuşatma ön ayarları (film / oyun / masaüstü) ölçülen gecikmeyle belgelenir. Otomatik seçim P1.10’dadır; bu madde ölçümü ve ön ayar tablosunu üretir, P1.10 onları uygular.
  - Hedef (gerçek donanımda ölçülecek): 60 Hz kaynakta p95 uçtan uca < 50 ms.
- **Efor:** M–L.

### P1.2 WebGPU hızlandırma yolu (WebGL2 / Canvas 2D yedekli)
- **Kaynak:** PR14-7 (yalnız önizleme yapıldı), WebGPU araştırması, Yeni.
- **Not:** LED önizlemesinin WebGPU → WebGL2 → Canvas 2D basamağı PR14-7 ile zaten yapıldı; durumu P1.10 başlığı altında kayda geçti. Bu madde **yalnız yakalama örneklemesidir**, önizlemeyi yeniden yapmaz.
- **Hedef:** Yakalama örneklemesini isteğe bağlı olarak GPU’ya almak: `importExternalTexture` ile kopyasız doku, compute shader ile kenar şeritlerini ortalama, yalnız 108 rengi `mapAsync` ile okuma.
- **Neden:** Bugün yakalama karesi Canvas 2D ile 128×72’ye küçültülüp CPU’da okunuyor. 108 LED için bu genelde yeter; ama yüksek çözünürlükte tam kenar ortalaması, 120 Hz ve zayıf CPU’lu cihazlarda (Tesla MCU2) GPU yolu ana iş parçacığı ve CPU yükünü azaltabilir.
- **Kabul / test:**
  - Yakalama kendi arka uç kararını verir; önizlemenin `lib/preview-tier.ts` kararını paylaşmaz (o modül bunu zaten yasaklıyor).
  - Basamaklar: WebGPU (gerçek adaptör + `requestDevice` + `device.lost` dinlenir) → WebGL2 (`texSubImage2D` + `readPixels`) → Canvas 2D (bugünkü yol). `importExternalTexture` ayrı denenir; başarısızsa `VideoFrame.copyTo` yoluna düşülür.
  - Aynı karede üç arka ucun çıktısı birim testinde ±1/255 içinde eşleşir (CPU referansına karşı).
  - Varsayılan **kapalı**; yalnız ölçümde CPU zamanı veya gecikme anlamlı düşerse açılır. Tesla’da GPU bellek bütçesi ölçülmeden açılmaz.
  - Cihaz kaybında yakalama kesilmeden alt basamağa düşer.
- **Efor:** L.

### P1.3 Wi-Fi / WebSocket LED taşıması (Web Serial olmayan ortamlar)
- **Kaynak:** AçıkKaynak (Tesla için “ESP32’nin kendi HTTP sayfası” ve röle önerisi), İnceleme (“WebSocket/Wi-Fi yalnız seri olmayan ortamlar için”), Yeni.
- **Hedef:** Web Serial yokken (Tesla, mobil) panel ESP32’ye yerel ağdan WebSocket ile Afx kareleri göndersin.
- **Neden:** Tesla’da Web Serial yok; bugün LED’e başka yol da yok.
- **Kabul / test:** Ortak bir `LedLink` arayüzü (seri ve WebSocket aynı yazıcıyı kullanır, kare adımlama P1.1 ile aynı). Firmware tarafında WebSocket alıcı aynı Afx çözücüsünü kullanır. Karışık içerik engeli belgelenir: HTTPS paneli düz `ws://` cihaza bağlanamaz; çözüm seçenekleri (ESP32’nin kendi sunduğu sayfa, yerel TLS) ölçülerek seçilir, barındırıcıya özel kod yazılmaz. Bulut röle gerekiyorsa ayrı karar olarak bu dosyaya gelir (sır ve hesap yok kuralıyla çelişmemeli). Loopback test + gerçek cihaz ölçümü.
- **Efor:** L.

### P1.4 Tesla için performans ve bellek bütçesi
- **Kaynak:** Tesla, PR14-8, Yeni.
- **Hedef:** Panelin ilk yükü ve çalışma belleği araçta güvenli sınırda kalsın.
- **Neden:** MCU2’de ağır sayfalar tarayıcıyı düşürebiliyor; arka planda sekmenin öldürülebileceği varsayılmalı.
- **Kabul / test:** `next build` çıktısından ilk yük JS bütçesi (ör. `/` için gzip sınırı) bir testle denetlenir. `onnxruntime-web` yalnız bayrak açıkken dinamik yüklenir (bugün `import()` ile; korunur, testlenir). `visibilitychange` ile gizlenince önizleme durur, kaynaklar bırakılır. Tesla UA’sında WebGPU önizleme varsayılan Canvas 2D olabilir (ölçüme göre). Araçta en az bir ölçüm (MCU2 veya MCU3) belgelenir.
- **Efor:** M.

### P1.5 HeroUI uyumu ve tema
- **Kaynak:** PR14-14, İnceleme (“Panel koyu temada kalıyor”), Yeni.
- **Hedef:** Panelin tamamı HeroUI v3 bileşenleri ve tema token’larıyla; açık/koyu tema seçilebilir.
- **Neden:** `app/layout.tsx` `className="dark"` ile sabit. Tesla gündüz/gece ve masaüstü kullanıcıları için tek tema zayıf.
- **Kabul / test:** Sistem temasını izleyen, `localStorage`’da tutulan tema seçimi; HeroUI token’ları dışında renk yok (bileşenlerde ham `<button>/<input>/<select>` bugün 0, öyle kalır); `heroui-react` ve `heroui-theming` skill kurallarına uyum denetimi. Dokunmatik hedefler ≥ 44 px. Erişilebilirlik: klavye ile tüm denetimler, `aria` etiketleri; bir lint/test kuralı ham öğe kullanımını yakalar.
- **Efor:** M.

### P1.6 Profil içe/dışa aktarma ve yapılandırma şema sürümü
- **Kaynak:** İnceleme (“Profil içe/dışa aktarma”, “Yapılandırma şeması sürümü”), PR14-19 (bulut profili kalktı).
- **Hedef:** Kullanıcı profillerini JSON dosyası olarak dışa/içe aktarabilsin; kayıtlı ayarların şema sürümü olsun.
- **Neden:** Profiller yalnız bu tarayıcının `localStorage`’ında; tarayıcı verisi silinince veya Tesla’da (site verisi kalıcılığı garanti değil) kaybolur. Sürümsüz şema gelecekte kırılır.
- **Kabul / test:** Zod şemasında `version` alanı ve göç fonksiyonu; eski kayıtla göç testi; dışa aktarılan dosya içe aktarıldığında aynı profil; bozuk dosya reddedilir. Sunucuya hiçbir şey gitmez.
- **Efor:** S–M.

### P1.7 Uçtan uca tarayıcı testi
- **Kaynak:** İnceleme (“Uçtan uca tarayıcı testi”), Yeni.
- **Hedef:** Gerçek tarayıcıda panel → sahte yakalama akışı → sahte seri port → bir kare → siyah kapatma.
- **Neden:** Bugünkü 432 test saf modülleri kapsıyor; yakalama ve Web Serial bağlamı tarayıcıda hiç koşmuyor.
- **Kabul / test:** Playwright (Chromium) ile sahte `getDisplayMedia` (canvas akışı) ve sahte `navigator.serial`; panelin bir Afx karesi yazdığı ve kaynak durunca kapattığı doğrulanır. Popup yok; eklenti testi ayrıca yalnız arka plan mesajlarını sınar.
- **Efor:** L.

### P1.8 Firmware derlemesi ve test vektörleri
- **Kaynak:** PR14-1, PR14-2, PR14-3, İnceleme (“Firmware vektörleri: `.ino` derlenmiyor”).
- **Hedef:** `AmbiFluxSerialAfx.ino` her değişiklikte derlensin; host ve firmware aynı vektörlerle sınansın.
- **Neden:** 16-bit dither, 1273 bayt RX tamponu ve `NEO_GRB` firmware kodunda zaten vardır (P1.10’da kayda geçti). PR #14’e göre ESP32 derlemesi madde 1 ve 2’den sonra tekrarlanmadı; host testleri var, `.ino` derlenmiyor. Bu madde o doğrulamadır, özellikleri yeniden yazmaz.
- **Kabul / test:** `arduino-cli compile` (ESP32-S3) belgelenmiş bir komutla geçer; Afx çerçeve, 16-bit dither ve GRB vektörleri hem `test/` hem firmware’de aynı dosyadan gelir. Gerçek donanımda 108 LED × 921600 baud bayt kaybı ölçümü kaydedilir.
- **Efor:** M.

### P1.9 Sinyal yokken ışığı kapatma ve arka plan rengi (sayfa yolu)
- **Kaynak:** İnceleme (“Sinyal yokken ışığı kesmek”, “Sabit arka plan rengi”), Hyperion planı.
- **Hedef:** Sayfa yolunda da eklentideki gibi öncelik çoklayıcı: kaynak susunca zaman aşımıyla arka plan rengine veya kapalıya geç.
- **Neden:** `PriorityMuxer` bugün yalnız eklentide (`extension/src/offscreen.ts`) kullanılıyor; web önce kararıyla sayfa yolu da aynı davranışı vermeli.
- **Kabul / test:** Sayfa yolu `PriorityMuxer` kullanır; siyah/sessiz kaynak N sn sonra arka plan rengine düşer; sahte saatli test.
- **Efor:** S–M.

### P1.10 Bilgisayarın NPU (Neural Processing Unit) çekirdeklerini kullanarak içerik türüne göre (oyun, film, masaüstü) LED renk ayarlarını, gecikmeyi ve işleme yükünü otomatik ayarlayan yapay zekâ destekli modül

- **Kaynak:** Resul, 7 Ara 2026.
- Bu başlık üç işi bir arada tutar: (1) içerik türüne göre otomatik ayar, (2) önizlemenin donanım (GPU) hızlandırması, (3) ESP32 tarafındaki dither / tampon / GRB düzeltmeleri. (2) ve (3) kodda büyük ölçüde hazırdır; aşağıda “bugün / eksik” ayrımı var. Gecikme ölçümü ve kare adımlama P1.1’de kalır (yinelenmez). Yakalama örneklemesinin GPU yolu P1.2’de kalır (önizleme değildir). Firmware derlemesi ve donanım ölçümü P1.8’de kalır.

#### 1) Yapay zekâ destekli uyarlama

- **Hedef:** İşlemci içindeki NPU (Neural Processing Unit), kullanıcının ne yaptığını (film, oyun, masaüstü) sınıflasın ve AmbiFlux ayarlarını **ekran kartını / GPU’yu yüklemeden** otomatik ayarlasın.
- **Neden:** Sınıflandırıcı iskeleti var ama sonucu motor ayarına bağlamıyor. Kullanıcı her içerik türünde yumuşatma, parlaklık ve yükü elle denemek zorunda.
- **Bugün (depoda):** `lib/content-policy.ts` eklendi (`game`/`film`/`browser-desktop` yumuşatma, hedef Hz ve renk politikaları; elle seçim otomatik kararı ezer). `lib/content-onnx.ts` ve `lib/content-class-worker.ts` varsayılan sırası **WebNN `deviceType: 'npu'` → WASM/CPU** olarak güncellendi; WebGPU çıkarımı yalnız paneldeki opt-in anahtarla açılır. Depoda ağırlık dosyası yoktur (`docs/content-model.md`); yoksa sezgisel çalışır. Core Ultra 9 285K + RTX 5070 gerçek donanım ölçümü **ölçülmedi**. Bkz. `docs/ecosystem-and-npu-research.md`.
- **Tarayıcıda NPU’ya nasıl erişilir:** WebNN API’si (`navigator.ml.createContext`, seçenek `deviceType: 'npu'`). Bu bir Chromium API’sidir. 9 Ekim 2026 tarihli WebNN uyumluluk tablosuna göre Windows 11 24H2+ üzerinde `kWebNNOnnxRuntime` varsayılan açıktır ve NPU, Windows ML / ONNX Runtime ile seçilebilir; macOS’ta Core ML yolu vardır (NPU için ek özellik bayrağı). Bağlam yine de yok olabilir veya `createContext` reddedilebilir: özellik her zaman denenerek açılır. **Çıkarım sırası:** önce WebNN `deviceType: 'npu'`, olmazsa seyrek çalışan küçük bir model ile WASM/CPU. **WebGPU çıkarımı varsayılan yedek değildir; yalnız isteğe bağlı (opt-in) açılır.** Amaç, sınıflandırırken ekran kartını meşgul etmemektir. Tesla araç tarayıcısında (Chromium 140 / 148) WebNN ve NPU çok büyük olasılıkla yoktur; yedek WASM/CPU’dur, NPU varsayılmaz. Firefox ve Safari’de WebNN beklenmez.
- **İşçiler:** Ağır iş Web Worker’larda yürür. Worker sayısı `navigator.hardwareConcurrency` ile sınırlanır; tarayıcı çekirdek sabitlemeye (pinning) izin vermez. ESP32-S3’te UART okuyucunun çekirdek 0’a pinlenmesi (`xTaskCreatePinnedToCore`) firmware’de zaten vardır; bu, tarayıcıdaki NPU yolu değildir.
- **Gizlilik:** Kareler ve sınıf skoru makineden çıkmaz; bulut yüklemesi yok. Elle içerik türü seçimi (otomatik / oyun / film / masaüstü) her zaman panelde vardır ve otomatik kararı ezer.
- **Deneme hedefi:** Resul’ün Intel Core Ultra 9 285K + RTX 5070 makinesi (işlemcide NPU vardır). WebNN + `deviceType: 'npu'` burada ölçülmeden “NPU çalışıyor” yazılmaz. Sınıflandırma sırasında RTX 5070 yükünün artmadığı da burada ölçülür.
- **Kabul / test:**
  - Politika tablosu birim testi: her sınıf için beklenen renk / yumuşatma / hedef gecikme / örnekleme yükü (P1.1’in ürettiği ön ayarları kullanır).
  - Varsayılan çıkarım sırası WebNN `deviceType: 'npu'`, sonra WASM/CPU’dur. WebGPU çıkarımı kapalı gelir; yalnız kullanıcı veya ayar açıkça isterse denenir (test).
  - Bugünkü `onnxruntime-web` “önce WebGPU, sonra WASM” sırası “önce NPU, sonra WASM” olacak şekilde değişir (`lib/content-onnx.ts`).
  - Sınıflandırma her karede değil, düşük sıklıkta çalışır (örnek: 1–2 saniyede bir); küçük model.
  - Core Ultra 9 285K + RTX 5070 üzerinde: sınıflandırma sırasında GPU (ekran kartı) kullanım artışı yaklaşık 0’dır. Ölçüm kaydedilir. WebGPU çıkarımı opt-in kapalıyken bu ölçüm geçer.
  - `deviceType: 'npu'` başarısız veya `navigator.ml` yokken yedek WASM/CPU’dur, WebGPU değildir; Tesla benzeri UA’da NPU denenmeden WASM/CPU’ya geçilebilir.
  - Bayrak kapalıyken veya model yokken sezgisel yeter; otomatik ayar yine çalışır.
  - Elle seçim otomatik kararı ezer (test).
  - Hiçbir kare veya tensör `fetch`/uzak uç noktaya gitmez (kod taraması + test).
  - 285K üzerinde ölçüm: gerçekten NPU mu, yoksa WASM/CPU yedeği mi kullanıldı; sonuç P1.10 notuna yazılır.
- **Efor:** L.
- **İlgili maddeler:** Eski P2.3 (WebNN üçüncü sağlayıcı) bu maddeye **taşındı**. Gerçek model dosyası hâlâ P2.4’tedir; P1.10 model olmadan sezgiselle başlar.

#### 2) WebGPU/WebGL önizlemenin donanım (GPU) hızlandırması

- **Bugün:** Yapıldı (PR14-7). `lib/preview-tier.ts` ve `components/LedColorPreview.tsx` gerçek adaptör + `requestDevice` ister, cihaz kaybında WebGL2’ye, o yoksa Canvas 2D’ye düşer. Yakalama bu kararı paylaşmaz.
- **Eksik:** Tesla’da önizleme basamağının ölçülmesi (P1.4). Yeni bir önizleme motoru yazılmaz.
- **Efor:** — (kod hazır; ölçüm P1.4).

#### 3) ESP32 tarafı: 16-bit dither, daha büyük tampon, düzeltilmiş GRB sıra

- **Bugün (firmware’de var):** `AmbiFluxSerialAfx/AmbiFluxSerialAfx.ino` içinde 16-bit zamansal dither (`stepDither16`, `DITHER16_STEP 257`, host’taki `stepTemporalDither16` ile aynı), `RX_BUFFER_SIZE 1273` (657 baytlık kare + `show()` penceresi; varsayılan 256 değil), `NEO_GRB + NEO_KHZ800` (host varsayılan `colorOrder` mantıksal `"rgb"`; ikisi birden GRB yapılmaz). Okuma, çekirdek 0’daki ayrı FreeRTOS görevinde sürer; üç tampon, bekleyen kare varsa yenisi eskinin üzerine yazar.
- **Eksik:** Bu üç özellik yeniden yazılmaz. Kalan iş P1.8’dir: `arduino-cli` derlemesi, ortak test vektörleri, 108 LED × 921600 baud donanım ölçümü. Stok Adalight için 8-bit host dither ayrıdır (P2.2) ve henüz bağlı değildir.
- **Efor:** — (kod hazır; doğrulama P1.8).

---

## P2 — Daha sonra

### P2.1 HDMI ürünü için ortak çekirdek
- **Kaynak:** Değişmez karar 4, İnceleme bölüm 2 madde 7, Yeni.
- **Hedef:** HDMI ürününün yeniden kullanacağı parçaları bu depoda temiz bir sınırla tutmak; HDMI’ye özgü hiçbir şeyi buraya koymamak.
- **Neden:** `lib/engine` zaten saf TypeScript ve tarayıcıdan bağımsız; protokol ve dither firmware ile paylaşılıyor. Sınır yazılı değilse iki ürün ayrışır.
- **Kabul / test:** `lib/engine` DOM/tarayıcı API’si içe aktarmaz (lint kuralı veya test). `FrameSource` arayüzü (RGBA kare + zaman damgası) belgelenir; sayfa yakalama bir uygulamasıdır. Afx protokol belirtimi `docs/` altında tek sayfa + vektör dosyaları. İsteğe bağlı: motorun ayrı bir paket olarak yayınlanması kararı (bu depoda HDMI kodu olmadan).
- **Efor:** M.

### P2.2 8-bit Adalight dither
- **Kaynak:** YH-eski “8-bit Adalight dither”, PR14-2, `lib/engine/dither.ts` `TODO(roadmap)`.
- **Hedef:** Stok Adalight/AWA cihazı eklenirse host 255 seviyede dither edip 8-bit göndersin.
- **Neden:** `createDither` / `LEVELS_8BIT` testli ama bağlı değil; bugün dither firmware’de 16-bit yapılıyor.
- **Kabul / test:** Cihaz türüne göre tek dither: Afx cihazında host dither kapalı, Adalight’ta açık; iki dither asla birlikte çalışmaz (test). Stok cihaz desteği gelmeden bağlanmaz.
- **Efor:** M.

### P2.3 WebNN üçüncü sağlayıcı
- **Taşındı:** 7 Ara 2026’da P1.10 altına alındı (Resul; NPU / WebNN yolu orada). Bu madde artık ayrı iş değildir. Gerçek model dosyası P2.4’te kalır.

### P2.4 Gerçek içerik modeli
- **Kaynak:** PR14-13, AçıkKaynak (“hazır açık lisanslı oyun/film/masaüstü modeli yok”).
- **Hedef:** Sezgiselin yetmediği durumlar için küçük, lisansı uygun bir sınıflandırıcı.
- **Neden:** Bugün yalnız sezgisel çalışıyor; model yolu var ama model yok.
- **Kabul / test:** Ağırlık lisansı belgelenir, dosya depoya girmez; belirsizlikte (sezgisel güveni düşükken) seyrek çalışır; Tesla’da kapalı varsayılan.
- **Efor:** L.

### P2.5 Kırpma / örnekleme dikdörtgeni ve efektler
- **Kaynak:** İnceleme (“Kırpma ve piksel atlama”, “Efektler”), Hyperion planı kademe 3–4.
- **Hedef:** Kullanıcı tanımlı örnekleme dikdörtgeni; seçilmiş birkaç efektin TypeScript’e taşınması.
- **Neden:** Çoklu monitör ve sinemaskop içerikte kenar seçimi; efektler ekran yokken değer katar.
- **Kabul / test:** Dikdörtgen profilde saklanır, örnekleme testleri; efektler saf fonksiyon, motorda `PriorityMuxer` önceliğiyle.
- **Efor:** M (kırpma), L (efektler).

### P2.6 Güncelleme kanalı
- **Kaynak:** İnceleme (“Güncelleme kanalı; sürüm `0.0.0`”).
- **Hedef:** `/v1/updates/manifest` gerçek sürüm ve indirme bilgisi döndürsün veya kaldırılsın.
- **Neden:** `data/updates.ts` hâlâ `0.0.0` yazıyor.
- **Kabul / test:** Sürüm `data/version.ts` ile eşleşir (mevcut sürüm testi genişletilir); boş kanal açıkça “yok” der.
- **Efor:** S.

### P2.7 Ses tepkisi
- **Kaynak:** İnceleme (“Ses tepkisi”).
- **Hedef:** `getUserMedia` + `AudioContext` ile müziğe tepki veren mod.
- **Neden:** Ekran yokken veya Tesla’da park hâlinde değer katar.
- **Kabul / test:** Ayrı kaynak olarak `PriorityMuxer`’a girer; izin istemi panelde HeroUI ile.
- **Efor:** M.

---

## P3 — Fikir / önce ölç

- **Document Picture-in-Picture görünür bağlam denemesi** (İnceleme): gizli sekme kısıtını hafifletebilir mi ölç; tepsi uygulaması yerine geçmez, DRM ve küçültülmüş pencere sınırını aşmaz. Efor S.
- **Örnekleme ızgarasını içeriğe göre seçmek** (İnceleme): 128×72 dışına çıkmak ancak P1.1 ölçümleri gösterirse. Efor M.
- **Çok süreçli hız sınırı** (İnceleme): `lib/ratelimit.ts` süreç içi; çok süreçli barındırmada bütçe çarpılır. Yalnız kötüye kullanım görülürse; sağlayıcıya özel depo eklenmez. Efor M.
- **İsteğe bağlı CI** (Yeni): kontrol zincirini GitHub Actions’ta Node 26 ile koşmak. Ajan yazışması için iş akışı eklenmez (bkz. `docs/agent-messaging.md`); bu yalnız test içindir ve sahibin onayıyla eklenir. Efor S.

---

## Eksik veya zayıf bulunanlar

| # | Bulgu | Neden önemli | Madde |
|---|---|---|---|
| 1 | Node 26 doğrulaması yapılmadı | Son koşu Node 22.14’te | P0.1 |
| 2 | CSP ve HSTS yok | Ekran içeriği işleyen sayfa XSS’e açık | P0.2 |
| 3 | `CORS_ORIGINS` etkisiz | Yanlış güven veren ayar | P0.3 |
| 4 | Eklenti köken ayrıştırıcısı düz `http://` kabul ediyor | Ağda taklit edilebilir köken | P0.4 |
| 5 | Tesla için hiçbir tespit veya mod yok | Ana hedef ama kodda yok | P0.6 |
| 6 | Arka plan yakalaması gerçekte ölçülmedi | Web önce kararı ölçümle doğrulanmalı | P0.7 |
| 7 | Uçtan uca gecikme ölçülmüyor | LED senkronu sezgiyle ayarlanıyor | P1.1 |
| 8 | WebGPU yalnız önizlemede | Yakalama hâlâ CPU’da | P1.2 |
| 9 | Web Serial dışında LED yolu yok | Tesla ve mobilde LED sürülemiyor | P1.3 |
| 10 | Tema sabit koyu | Tesla gündüz ve erişilebilirlik | P1.5 |
| 11 | Profil yedeği yok, şema sürümsüz | `localStorage` kaybı ve gelecekteki göç | P1.6 |
| 12 | Tarayıcıda uçtan uca test yok | Yakalama ve seri yol hiç gerçek tarayıcıda koşmuyor | P1.7 |
| 13 | Firmware derlenmiyor | RX/dither/GRB değişiklikleri derlenmeden duruyor | P1.8 |
| 14 | Sayfa yolunda öncelik çoklayıcı yok | Kaynak susunca davranış eklentiden farklı | P1.9 |
| 15 | Motor sınırı yazılı değil | HDMI ürünüyle ayrışma riski | P2.1 |
| 16 | Güncelleme manifesti `0.0.0` | Yanıltıcı uç nokta | P2.6 |
| 17 | Sınıf sonucu motor ayarına bağlı değil; WebNN yok | Otomatik renk/gecikme/yük ayarı yok | P1.10 |

## PR #14 maddeleri 1–19: izlenebilirlik

Durum PR #14 açıklaması, yorumları ve depo içeriğine göredir.

| Madde | Konu | Durum | Kalan iş |
|---|---|---|---|
| 1 | ESP32 RX tamponu | Yapıldı (`RX_BUFFER_SIZE 1273`) | Derleme + donanım ölçümü → P1.8 |
| 2 | 16-bit dither | Yapıldı (firmware zamansal dither) | 8-bit Adalight → P2.2; derleme → P1.8 |
| 3 | GRB renk sırası | Yapıldı; renk sırası sihirbazı `components/LayoutCard.tsx`’e bağlı | Vektörler → P1.8 |
| 4 | İstemci IP / hız sınırı | Yapıldı (`CLIENT_IP_HEADER`, `CLIENT_IP_HOPS`) | Çok süreç → P3 |
| 5 | Lisans refresh yaşı | **Eskidi** (madde 19 lisansı kaldırdı) | Yok |
| 6 | Eklenti köken daraltma | Yapıldı (`AMBIFLUX_EXTENSION_ORIGINS` yalnız `https://` + izin gerekçeleri + Chrome 120) | Yok |
| 7 | WebGPU önizleme | Yapıldı (önizleme; P1.10’da kayda geçti) | Yakalama hızlandırma → P1.2 |
| 8 | Suspense / akış | Yapıldı (`test/panel-streaming.test.ts`) | Tesla bütçesi → P1.4 |
| 9 | Barındırıcıdan bağımsızlık | Yapıldı (uygulama kodunda Vercel/Hostinger geçmiyor) | Koru: değişmez karar 5 |
| 10 | Ölü kod + yol haritası | Yapıldı | Bu belge yerini aldı |
| 11 | Worker yakalama, mute/donmuş/siyah | Yapıldı; ölçüm tablosu `docs/capture-limits.md` (`ölçülmedi`) | Gerçek donanım/tarayıcı ölçümü → `docs/capture-limits.md` |
| 12 | Arayüzsüz eklenti | Yapıldı; tek yakalama sahipliği eklendi (`lib/capture-ownership.ts`) | Yok |
| 13 | ONNX içerik sınıfı | Yapıldı (`WebNN NPU → WASM/sezgisel`, opt-in WebGPU, politika motoru) | 285K + RTX 5070 ölçümü (**ölçülmedi**); model → P2.4 |
| 14 | HeroUI denetimi | Yapıldı | Tema, erişilebilirlik → P1.5 |
| 15 | Cursor kurulumu | Yapıldı | Yok |
| 16 | Bağımlılıklar + güvenlik raporu | Yapıldı (`npm run audit` + `docs/security-report.md` güncellendi; `npm audit` 0) | Node 26 → P0.1 |
| 17 | `agents/` tek kaynak | Yapıldı (`agents:check` geçiyor) | Yok |
| 18 | README | Yapıldı | Her P0/P1 sonrası güncelle |
| 19 | Lisansın kaldırılması | Yapıldı (Supabase dizini de silindi) | Koru: değişmez karar 7 |

Önceki yol haritasının üç bölümü: “CORS başlıkları” → P0.3, “WebNN” → P1.10 (eski P2.3 buraya taşındı), “8-bit Adalight dither” → P2.2. “Mimari kararlar” → Değişmez kararlar.

## Reddedilen veya kapsam dışı

- Yerel yardımcı (Desktop Duplication / `Windows.Graphics.Capture`) ve native messaging: değişmez karar 2–3.
- Electron / Tauri tepsi uygulaması: değişmez karar 3.
- ESP32’de HDMI yakalama: ayrı ürün, değişmez karar 4.
- Lisans, ödeme webhook’u, koltuk yönetimi, bulut profil eşitlemesi: değişmez karar 7.
- Solid / Svelte / Preact veya çatı değişimi: `docs/stack-alternatives.md` önerisi, değişmez karar 8.

## Ajanlar için çalışma kuralı

1. İşi P0’dan başlayarak sırayla al; bir P0 bitmeden P1’e geçme, sahibi başka sıra istemedikçe.
2. Her madde için ayrı commit; mesajda madde numarası (ör. `P0.3:`).
3. Her maddeden sonra tam kontrol zinciri: `npm run lint`, `typecheck`, `typecheck:extension`, `npm test`, `build:extension`, `build`, `agents:check`, `npm audit`.
4. Force push yok. Değişmez kararlarla çelişen bir şey gerekiyorsa yapma; `ambi` etiketli issue ile sor (`docs/agent-messaging.md`).
5. Ölçülmeyen şeyi “yapıldı” diye yazma; “ölçülmedi” de.
6. Bu belgede madde bitince “Bugünkü durum” tablosunu ve izlenebilirlik tablosunu güncelle.
