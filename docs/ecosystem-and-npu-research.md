# Açık Kaynak Ekosistem ve WebNN NPU Araştırması

Bu belge AmbiFlux masaüstü PC kontrol paneli için incelenen açık kaynak depoları, tarayıcı WebGPU/WebNN standartlarını ve Intel Core Ultra 9 285K NPU çekirdekleriyle GPU’yu yüklemeden çalıştırılan yetenekleri özetler. Ölçülmemiş donanım metrikleri her zaman **ölçülmedi** olarak bırakılır.

---

## 1. AmbiFlux İçin Yararlı Açık Kaynak Depolar ve Standartlar

| Alan | Repo / Kaynak | Lisans | AmbiFlux ile Uyumu ve Kullanım Durumu |
|---|---|---|---|
| **Motor & Renk Hattı** | `awawa-dev/HyperHDR` | MIT | Infinite Color Engine (ICE) kayan nokta renk hattı, siyah bant ve yumuşatma algoritmaları (`lib/engine/` için saf referans; lisans uyumlu). |
| **Motor & Öncelik** | `hyperion-project/hyperion.ng` | MIT | Çok katmanlı `PriorityMuxer`, efekt motoru (`lib/engine/effects.ts`) ve kenar örnekleme (`docs/hyperion-port-plan.md`, `P1.9`, `P2.5`). |
| **Yüksek Hızlı USB Firmware** | `awawa-dev/HyperSerialESP32` | MIT | ESP32-S3 native USB-CDC ile 921600+ baud seri akış ve Fletcher256-wrap sağlama toplamı (`AmbiFluxSerialAfx/AmbiFluxSerialAfx.ino`, `docs/afx-protocol.md`). |
| **ESP32-S3 Sürücüleri** | `Makuna/NeoPixelBus` · `FastLED/FastLED` | LGPL / MIT | ESP32-S3 RMT/DMA kanallarıyla CPU kilitlemeden kare çıkışı referansı. |
| **Tarayıcıdan Firmware Yükleme** | `espressif/esptool-js` · `esphome/esp-web-tools` | Apache-2.0 | `esptool-js` (`0.7.1`, dinamik `import()`) ile kullanıcı Arduino IDE kurmadan doğrudan Web Serial üzerinden yerel `.bin` (veya varsa aynı kökenden `/firmware/manifest.json`) yükleyebilir (`lib/firmware-flasher.ts`, `components/DeviceCard.tsx`). |
| **Sıfır-Kopya GPU Yakalama** | `webgpu/webgpu-samples` · W3C WebGPU (`importExternalTexture` + `textureSampleBaseClampToEdge`) | BSD-3-Clause / Standart | `P1.2` (isteğe bağlı / opt-in): `VideoFrame` kopyalamadan WebGPU compute shader içinde kenar ortalaması alıp yalnız LED renklerini `mapAsync` ile okuma; `device.lost` durumunda WebGL2 → Canvas 2D yedeği (`lib/capture-gpu.ts`). |
| **Algısal Renk Uzayı (OKLab / OKLCH)** | `Evercoder/culori` · Björn Ottosson OKLab/OKLCH | MIT | `lib/engine/adjust.ts` ve `lib/engine/smooth.ts`: isteğe bağlı (`colorSpace: 'oklab'`) algısal yumuşatma, ΔL tabanlı asimetrik saldırı/sönüm ve renksiz geçiş koruması. |
| **Ses Tepkisi** | `LedFx/LedFx` (yalnız konsept) | GPL | `P2.7` (isteğe bağlı / opt-in): Web `AudioContext` FFT bant enerjisi (`lib/engine/audio.ts`, `lib/audio-capture.ts`; GPL kod kopyalanmaz, saf TS yeniden yazılır). |
| **Tarayıcıda NPU (WebNN)** | `webmachinelearning/webnn-samples` · `intel/AI-PC-Samples` · `onnxruntime-web` (`webnn` EP) · `huggingface/transformers.js` | W3C / Apache-2.0 / MIT | Windows 11 24H2+ masaüstü Chrome/Edge üzerinde `navigator.ml.createContext({ deviceType: 'npu' })` ile INT8/FP16 küçük görsel modelleri NPU’da çalıştırma (`P1.10`, `P2.4+`). |

### Kalibrasyon, Kamera Eşleme ve Yüksek Hızlı Seri Sürücüler

| Alan | Repo / Kaynak | Lisans | AmbiFlux İçin Sağladığı Fikir ve Uyarlama |
|---|---|---|---|
| **Kamera / Geometri Kalibrasyonu** | `dinvlad/HyperVision` | MIT | Web kamerasıyla monitör köşe/lens bozulmasını (`calibrate_camera.py`, `calibrate_screen.py`) otomatik eşleme referansı; ileride isteğe bağlı web kamerası otomatik hizalama için temel oluşturur. |
| **4 Köşe Perspektif / Sihirbaz** | `vasmarfas/universal-ambient-light` | MIT | Sürükle-bırak köşe eşleme ve yön doğrulama yaklaşımları; masaüstü PC panelinde yamukluk (Keystone) ve tek tıkla başlangıç noktası sihirbazı için UX referansı. |
| **Yüksek Hızlı Seri Alternatif** | `awawa-dev/HyperSerialPico` | MIT | `HyperSerialESP32` yanında RP2040/RP2350 kartlar için de el sıkışma ve veri bütünlüğü doğrulama referansı (Afx uyumlu seri akış). |
| **Kayan Nokta Renk & Luciferin** | `sblantipodi/firefly_luciferin` | GPL / konsept | Kayan nokta renk işleme ve zamansal dither yaklaşımları; AmbiFlux saf TypeScript hattı (`lib/engine/`) ile kavramsal karşılaştırma referansı (kod kopyalanmaz). |
| **Ekosistem & RGB Köprüleri** | `OpenRGBorg/OpenRGB` · `KorbSoft/AmbiEdge` · `thetobysiu/auralight` · `Prismatik / Lightpack` | GPL / MIT | Çoklu cihaz/PC RGB senkron mimarisi, Adalight/Serial hedef uyumu ve ekran-kenar eşleme referansları (masaüstü tepsi uygulaması veya GPL kod eklenmez; yalnızca mimari ve uyumluluk referansı). |

**AmbiFlux'ta Uygulanan Etkileşimli Kalibrasyon Yöntemleri (`lib/engine/calibration.ts`, `components/LedFrame.tsx`, `components/LayoutCard.tsx`):**
- **İşaretçi testi (`0→1→2`):** `LED 0` parlak beyaz, `1–3` yeşil, `4–6` kırmızı ve son LED mavi yanarak başlangıç konumu ile ilk ilerleme yönünü tek bakışta doğrulatır.
- **Koşan ışık (Chase):** Başlangıçtan itibaren akan beyaz+turkuaz kuyruk animasyonuyla şeridin gerçek fiziksel dönüş yönünü hem önizlemede hem bağlı USB şeritte gösterir.
- **4 Kenar rengi (Üst=Kırmızı, Sağ=Yeşil, Alt=Mavi, Sol=Sarı):** LED sayılarının ve kenar geçişlerinin ekrandaki gerçek fiziksel kenarlarla örtüşmesini saniyeler içinde kontrol ettirir.
- **Tek LED gezgini:** Kaydırıcı veya `-1 / +1` adımlarıyla tek bir LED'i (ve komşularını kehribar) yakarak kesin fiziksel numarayı bulmayı sağlar.
- **Önizlemede tıklayarak LED 0 seçimi & tek tıkla düzelticiler:** Önden bakış yön okları eşliğinde önizlemedeki herhangi bir LED'e tıklayarak onu doğrudan `LED 0` yapma, fiziksel LED 0'ı koruyarak yönü ters çevirme (`Yönü ters çevir`) ve arkadan bakarak kurulan şeridi tek tıkla düzeltme (`Arkadan montaj yaptım: Sol ↔ Sağ`).

> **Mimari kural:** Depo masaüstü PC tarayıcısı (Chrome, Edge, Firefox) + ESP32-S3 + saf `lib/engine/` sınırında kalır; yerel yardımcı (tray/Electron), Tesla araç tarayıcısı özel akışları veya HDMI kart sürücü kodu eklenmez (`docs/roadmap.md` Değişmez Kararlar 1–4 ve 10).

---

## 2. Intel Core Ultra 9 285K NPU Kullanımı ve P2.4+ Sahne Yetenekleri

AmbiFlux kontrol paneli masaüstü oyun veya video sırasında RTX 5070 gibi ayrık GPU’yu yormamak için sınıflandırmada varsayılan olarak **`/models/content.onnx` (WebNN NPU) → Yerel WebNN `MLGraphBuilder` NPU grafı (`lib/content-webnn.ts`) → ONNX WASM → `sezgisel`** sırasını izler (`lib/content-policy.ts`, `lib/content-onnx.ts`, `lib/content-class-worker.ts`). Harici `.onnx` ağırlık dosyası bulunmasa bile WebNN (`navigator.ml`) etkin bir Chrome/Edge tarayıcısında `createWebNnNpuModel()` ile sıfır indirmeli yerel sinir ağı grafı doğrudan `deviceType: 'npu'` üzerinde derlenip çalıştırılır. WebGPU çıkarımı varsayılan kapalıdır ve yalnız paneldeki **“WebGPU çıkarımına izin ver”** anahtarı açıldığında devreye girer.

### Kurulum Koşulları (Windows 11 Masaüstü + Chromium)
1. Windows 11 (24H2+) ve güncel Intel NPU (`Intel(R) AI Boost`) sürücüsü.
2. Masaüstü Chrome veya Edge adres çubuğunda `chrome://flags/#web-machine-learning-neural-network` (**WebNN API**) bayrağının **Enabled** yapılması (kapalıysa tarayıcı `navigator.ml` sunmaz; panel bunu açıkça bildirir).
3. İsteğe bağlı aynı köken `/models/content.onnx` dosyası (`float32[1, 3, 18, 32]` NCHW `[0..1]` girdi; 3 sınıf logit’i `[game, film, browser-desktop]` ve isteğe bağlı 6-çıktılı ya da ikincil `'signals'` `[1, 3]` `[subtitleHudScore, trueLetterboxScore, flashScore]` tensörü). Dosya yoksa dış ağ isteği yapılmaz; `createWebNnNpuModel` (NPU hazırsa) veya `sezgisel` analizci 0 GPU yüküyle çalışır.

### Canlı NPU / Çıkarım Tanı Satırı (`components/LayoutCard.tsx`)
Paneldeki **`data-testid="npu-diagnostic-readout"`** alanı, kullanıcının Chrome/Edge üzerinde aktif arka ucu doğrudan doğrulayabilmesi için canlı olarak şunları gösterir:
- Etkin çıkarım arka ucu: `webnn-npu` | `wasm` | `webgpu` | `sezgisel`
- Son çıkarım gecikmesi: `ms` cinsinden (`latencyMs`)
- WebNN NPU yoklama durumu: `WebNN NPU: hazır` / `yok` / `beklemede` (sayfa açılışında `probeWebNnNpuDetailed()` ile ölçülür ve bayrak kapalıysa `chrome://flags/#web-machine-learning-neural-network` uyarısı gösterir)

### Uygulanan NPU / Sahne Uyarlama Yetenekleri (`P1.10` & `P2.4+`)

1. **İçerik Türüne Göre Otomatik Motor Politikası (`lib/content-policy.ts`):**
   - `game`: 120 Hz hedef hız, hızlı tepkili `asymmetric` yumuşatma (`80 ms`), canlı doygunluk (`1.15×`), siyah kenar algılama kapalı.
   - `film`: 60 Hz, sinematik `decay` (`180 ms`), siyah kenar (letterbox) algılama açık, renkli arka ışık (`backlightColored: true`).
   - `browser-desktop`: 30 Hz, yumuşak `linear` (`240 ms`), göz konforu için sakin doygunluk (`0.90×`).
   - Elle seçim (`Oyun / Film / Masaüstü`) otomatik kararı her zaman ezer.
2. **Altyazı / Sabit Oyun HUD Maskelemesi (`applySubtitleHudMask`, `lib/engine/scene.ts`):**
   - Alt orta bölgedeki (`x ∈ [0.25, 0.75]`, `yMin >= 0.75`) izole parlak beyaz altyazı/HUD sıçramalarını komşu alt kenar LED tonuna yumuşatarak beyaz parlamayı önler.
3. **Akıllı Letterbox / Karanlık Sahne Ayrımı (`shouldAllowLetterboxBorder`, `lib/engine/scene.ts`):**
   - Gerçek sinemaskop siyah şeridi karanlık korku/uzay sahnelerinden ayırır (`trueLetterboxScore < 0.5` iken `BorderDetector` devre dışı bırakılarak yanlış kenar kırpması engellenir).
4. **Kare İçi Flaş / Strobe Göz Koruması (`createFlashGuard`, `lib/engine/scene.ts`):**
   - `processRgba` içinde her karede `LinearGrid` ortalama parlaklık sıçramalarını (`> 0.45`) veya hızlı karanlık↔aydınlık geçişlerini (`>= 3/s`) yakalar, kazancı yumuşakça kısar (`minGain = 0.40`) ve `~1500 ms` içinde kademeli olarak geri açar.
5. **Sinyal Kesilmesinde Atmosfer Rengi / Kapatma (`P1.9`, `lib/browser-capture.ts`):**
   - `PriorityMuxer` yakalama zaman aşımında loş arka plan rengine (`PRIORITY_SLOTS.BACKGROUND`) veya siyah kapatmaya (`OFF`) yumuşakça geçer.
6. **Ses + Efekt Birleşik Mod (`P2.5` & `P2.7`, `lib/engine/effects.ts`, `lib/audio-capture.ts`):**
   - Yerleşik ortam efektleri (`Nefes`, `Sıcak beyaz`, `Gökkuşağı`, `Şömine`) ve isteğe bağlı `AudioContext` FFT ses tepkisi (`PRIORITY_SLOTS.EFFECT` / `AUDIO`).

---

## 3. Gerçek Donanım Ölçüm Tablosu

| Ortam / Metrik | Hedef | Mevcut Durum |
|---|---|---|
| Core Ultra 9 285K WebNN `deviceType: 'npu'` aktifliği | `npuAvailable === true`, `backend === 'webnn-npu'` | **ölçülmedi** (panel canlı tanı satırı hazır; `/models/content.onnx` eklendiğinde ölçülecek) |
| RTX 5070 GPU yük artışı (NPU / sezgisel açıkken) | ~0% ek GPU yükü | **ölçülmedi** |
| 60 Hz kaynakta gerçek LED p95 uçtan uca gecikme (`P1.1`) | `< 50 ms` | **ölçülmedi** (tarayıcı içi pipeline `p50`/`p95` telemetrisi eklendi) |
| WebGPU `importExternalTexture` vs Canvas 2D CPU süresi (`P1.2`) | GPU yolunda anlamlı CPU düşüşü | **ölçülmedi** |
| Gerçek ESP32-S3 Web Serial flasher & 921600 baud uzun akış (`P1.8`) | 0 bayt kaybı, başarılı flash | **ölçülmedi** (donanım bağlı değil) |
