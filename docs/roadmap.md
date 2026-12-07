# Yol haritası

Silinmeyen, bugün bağlı olmayan parçalar. Her biri kodda `TODO(roadmap):` ile işaretli.

## Mimari kararlar

- Birincil çözüm web uygulamasının kendisidir.
- Tarayıcı eklentisi son çaredir. Yalnız bir eklenti API’si gerçekten zorunluysa kullanılır.
- Eklentinin arayüzü yoktur. Popup, options sayfası ve sidebar yoktur. Native messaging yoktur.
- Windows tepsi uygulaması ve yerel yardımcı reddedilmiştir.
- HDMI ayrı bir üründür. Bu uygulamanın kapsamında değildir.

## CORS başlıkları

`CORS_ORIGINS` okunup `config.corsOrigins` içinde duruyor. Hiçbir yanıt `Access-Control-Allow-Origin` yazmıyor. İstek `Origin` değeri listedeyse başlığı ekle; boş liste same-origin kalsın.

## WebNN

İçerik sınıflandırıcı bugün WebGPU çalıştırma sağlayıcısını dener, olmazsa WASM. WebNN ileride üçüncü sağlayıcı olabilir. Yerel NPU (Windows ML / DirectML) kapsam dışıdır; yerel uygulama yok.

## 8-bit Adalight dither

`lib/engine/dither.ts` içindeki `createDither` / `LEVELS_8BIT` testli ama tele bağlı değil. `Afx` 16-bit değeri firmware’de dither ediliyor. Stok bir Adalight/AWA cihazı eklenirse host 255 seviyede dither edip 8-bit göndermeli; iki dither birden çalışmamalı.
