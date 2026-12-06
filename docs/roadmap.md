# Yol haritası

Silinmeyen, bugün bağlı olmayan parçalar. Her biri kodda `TODO(roadmap):` ile işaretli.

## CORS başlıkları

`CORS_ORIGINS` okunup `config.corsOrigins` içinde duruyor. Hiçbir yanıt `Access-Control-Allow-Origin` yazmıyor. İstek `Origin` değeri listedeyse başlığı ekle; boş liste same-origin kalsın.

## WebNN

İçerik sınıflandırıcı bugün WebGPU çalıştırma sağlayıcısını dener, olmazsa WASM. WebNN ileride üçüncü sağlayıcı olabilir. Yerel NPU (Windows ML / DirectML) kapsam dışıdır; yerel uygulama yok.

## 8-bit Adalight dither

`lib/engine/dither.ts` içindeki `createDither` / `LEVELS_8BIT` testli ama tele bağlı değil. `Afx` 16-bit değeri firmware’de dither ediliyor. Stok bir Adalight/AWA cihazı eklenirse host 255 seviyede dither edip 8-bit göndermeli; iki dither birden çalışmamalı.
