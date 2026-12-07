# Açık Kaynak Ekosistem ve WebNN NPU Araştırması

Bu belge AmbiFlux’u geliştirmek için incelenen açık kaynak depoları, tarayıcı WebGPU/WebNN standartlarını ve Intel Core Ultra 9 285K NPU çekirdekleriyle GPU’yu yüklemeden yapılabilecek özellikleri özetler. Ölçülmemiş donanım metrikleri her zaman **ölçülmedi** olarak bırakılır.

---

## 1. AmbiFlux İçin Yararlı Açık Kaynak Depolar ve Standartlar

| Alan | Repo / Kaynak | Lisans | AmbiFlux ile Uyumu ve Kullanım Fikri |
|---|---|---|---|
| **Motor & Renk Hattı** | `awawa-dev/HyperHDR` | MIT | Infinite Color Engine (ICE) kayan nokta renk hattı, HDR/Dolby Vision ton eşleme fikirleri, gelişmiş siyah bant ve yumuşatma algoritmaları (`lib/engine/` için saf referans; lisans uyumlu). |
| **Motor & Öncelik** | `hyperion-project/hyperion.ng` | MIT | Çok katmanlı `PriorityMuxer`, efekt motoru ve kenar örnekleme (`docs/hyperion-port-plan.md` ve `P1.9`/`P2.5` ile uyumlu). |
| **Yüksek Hızlı USB Firmware** | `awawa-dev/HyperSerialESP32` | MIT | ESP32-S3 native USB-CDC ile 2 Mbaud+ seri akış ve Fletcher sağlama toplamı (`P1.8` firmware doğrulama referansı). |
| **Kablosuz / Tesla Yolu** | `awawa-dev/Hyperk` · `wled/WLED` · `MoonModules/WLED-MM` | MIT | Web Serial bulunmayan ortamlarda (Tesla araç tarayıcısı, mobil) yerel ağ üzerinden **DDP / WebSocket** ile düşük gecikmeli LED sürme (`P1.3`). |
| **ESP32-S3 Sürücüleri** | `Makuna/NeoPixelBus` · `FastLED/FastLED` | LGPL / MIT | ESP32-S3 RMT/DMA kanallarıyla CPU kilitlemeden kare çıkışı. |
| **Tarayıcıdan Firmware Yükleme** | `esphome/esp-web-tools` | Apache-2.0 | Kullanıcı Arduino IDE kurmadan tarayıcıdan Web Serial ile doğrudan `AmbiFluxSerialAfx` yükleyebilir. |
| **Ses Tepkisi** | `LedFx/LedFx` (yalnız konsept) | GPL | `P2.7` Web `AudioContext` FFT bant enerjisi ve ritim algılama fikirleri (GPL kod kopyalanmaz; saf TS yeniden yazılır). |
| **Sıfır-Kopya GPU Yakalama** | W3C WebGPU `importExternalTexture` + `textureSampleBaseClampToEdge` | Standart | `P1.2`: `VideoFrame` kopyalamadan GPU compute shader içinde kenar ortalaması alıp yalnız 108 LED rengini `mapAsync` ile okuma. |
| **Tarayıcıda NPU (WebNN)** | `webmachinelearning/webnn-samples` · `intel/AI-PC-Samples` · `onnxruntime-web` (`webnn` EP) · `huggingface/transformers.js` | W3C / Apache-2.0 / MIT | Windows 11 24H2+ / Edge / Chrome üzerinde `navigator.ml.createContext({ deviceType: 'npu' })` ile INT8/FP16 küçük görsel modellerini NPU’da çalıştırma (`P1.10`). |

> **Mimari kural:** Depo yerel yardımcı (tray/Electron) veya HDMI kart kodu eklemez (`docs/roadmap.md` Değişmez Kararlar 1–4); fikirler tarayıcı + ESP32-S3 + saf `lib/engine/` sınırında uyarlanır.

---

## 2. Intel Core Ultra 9 285K NPU Kullanımı (GPU Yükü ~0 Hedefi)

AmbiFlux kontrol paneli oyun veya video sırasında RTX 5070 gibi ayrık GPU’yu yormamak için sınıflandırmada varsayılan olarak **`webnn-npu` → `wasm` / sezgisel** sırasını izler (`lib/content-policy.ts`, `lib/content-onnx.ts`). WebGPU çıkarımı varsayılan olarak kapalıdır ve yalnız paneldeki **“WebGPU çıkarımına izin ver”** anahtarı açıldığında devreye girer.

### Kurulum Koşulları (Windows 11 + Chromium)
1. Windows 11 (24H2+) ve güncel Intel NPU (AI Boost) sürücüsü.
2. Chrome veya Edge (`chrome://flags/#web-machine-learning-neural-network` etkin veya varsayılan açık Chromium sürümü).
3. İsteğe bağlı `/models/content.onnx` dosyası (`1×3×18×32` NCHW float32); dosya yoksa tarayıcı ağ isteği dışında kalır ve sezgisel sınıflandırıcı 0 GPU yüküyle çalışmaya devam eder.

### NPU Üzerinde Çalıştırılabilecek 6 Yetenek

1. **İçerik Türüne Göre Otomatik Motor Politikası (Kodlandı — `lib/content-policy.ts`):**
   - `game`: 120 Hz hedef hız, hızlı tepkili `asymmetric` yumuşatma, canlı doygunluk (`1.15×`), siyah kenar algılama kapalı.
   - `film`: 60 Hz, sinematik `decay` (`180 ms`), siyah kenar (letterbox) koruması açık, sıcak/renkli arka ışık (`backlightColored: true`).
   - `browser-desktop`: 30 Hz, yumuşak `linear` (`240 ms`), göz konforu için sakin doygunluk (`0.90×`).
   - Elle seçim (`Oyun / Film / Masaüstü`) otomatik kararı her zaman ezer.
2. **Altyazı / Sabit Oyun HUD Maskelemesi (Öneri — P2+):**
   - 1 Hz NPU çıkarımıyla alt ortadaki beyaz altyazı veya sabit HUD bölgelerini kenar örnekleme ağırlığından düşürme.
3. **Akıllı Letterbox / Karanlık Sahne Ayrımı (Öneri — P2+):**
   - Gerçek sinemaskop siyah şeridi karanlık korku/uzay sahnelerinden ayırarak yanlış kenar kırpmasını önleme.
4. **Flaş / Strobe ve Parlama Yumuşatma (Öneri — P2+):**
   - Ani tam ekran beyaz parlamaları algılayıp geçici parlaklık tavanını yumuşatma.
5. **Karanlık Sahne Atmosfer Rengi (Öneri — P2+):**
   - Çok karanlık karelerde şeridi tamamen söndürmek yerine sahnenin baskın tonunu düşük arka ışıkta tutma.
6. **Ses + Sahne Birleşik Mod (`P2.7` ile):**
   - `AudioContext` ses enerjisi ile NPU sahne sınıfını birleştirip müzik/oyun/film geçişi yapma.

---

## 3. Gerçek Donanım Ölçüm Tablosu

| Ortam / Metrik | Hedef | Mevcut Durum |
|---|---|---|
| Core Ultra 9 285K WebNN `deviceType: 'npu'` aktifliği | `npuAvailable === true`, `backend === 'webnn-npu'` | **ölçülmedi** |
| RTX 5070 GPU yük artışı (NPU / sezgisel açıkken) | ~0% ek GPU yükü | **ölçülmedi** |
| 60 Hz kaynakta gerçek LED p95 uçtan uca gecikme (`P1.1`) | `< 50 ms` | **ölçülmedi** (tarayıcı içi pipeline `p50`/`p95` telemetrisi eklendi) |
