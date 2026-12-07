# İçerik sınıfı

Bayrak kapalıyken sınıflandırıcı çalışmaz. Paneldeki anahtar `ambiflux.classify` anahtarıyla bu tarayıcıda durur. Varsayılan kapalıdır.

Açıkken bir Worker, yakalanan kareyi seyrekleştirir. Sınıflar: `game`, `film`, `browser-desktop`.

## Model yoksa

`/models/content.onnx` yoksa heuristic çalışır: üst ve alt şerit siyahsa film, doygun ve hareketliyse oyun, değilse masaüstü. Ağırlık dosyası depoya konmaz.

## Model varsa

`onnxruntime-web` (npm `1.31.1`, MIT) varsayılan olarak önce WebNN NPU (`{ name: 'webnn', deviceType: 'npu' }`), olmazsa WASM/CPU dener (`lib/content-onnx.ts`, `lib/content-policy.ts`). WebGPU çıkarımı ekran kartını yüklememek için varsayılan kapalıdır ve yalnız paneldeki opt-in anahtarla açılır. Girdi adı modelin ilk girdisidir. Şekil `float32[1,3,18,32]`, NCHW, 0..1. Çıktı üç skor; sıra oyun, film, masaüstü.

microsoft/onnxruntime GitHub deposu Kasım 2026’dan beri 404 verdiği bildiriliyor. Paket yine de npm’de yayında ve lisansı MIT. Ağırlığın kendi lisansı ayrıca okunmalı; bu depo ağırlık taşımaz.

Dönüştürme, elinizdeki küçük bir sınıflandırıcıyı ONNX’e aktarıp `public/models/content.onnx` yoluna koymaktır. Örnek araç: `python -m tf2onnx` veya PyTorch `torch.onnx.export`. Dosya yerinde değilse uygulama heuristic’te kalır.

Yerel bir Windows ML / DirectML uygulaması kapsam dışıdır. Tarayıcıdaki NPU (Neural Processing Unit) yolu WebNN API’sidir (`deviceType: 'npu'`); `lib/content-policy.ts` ile `Oyun`, `Film` ve `Masaüstü` sınıfları yumuşatma, hedef hız (`120/60/30 Hz`), siyah kenar ve arka ışık politikalarına bağlanmıştır. Gerçek Core Ultra 9 285K NPU / RTX 5070 donanım ölçümü henüz **ölçülmedi**.

## CSP notu (`'wasm-unsafe-eval'`)

`onnxruntime-web` WASM yürütücüsü tarayıcıda WebAssembly modüllerini derler. Katı CSP (`script-src 'self' 'nonce-…'`) altında WASM başlatabilmek için politikada `'wasm-unsafe-eval'` yer alır (`lib/security-headers.ts`); bu, `'unsafe-eval'` olmadan yalnız WebAssembly derlemesine izin verir.
