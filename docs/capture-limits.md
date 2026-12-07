# Yakalama sınırları

Sayfa yolu kareleri bir Worker’da okur (`MediaStreamTrackProcessor`). Sekme gizlenince bu okuma sayfanın `requestVideoFrameCallback` zamanlayıcısına bağlı değildir. API yoksa yedek, gizli bir `<video>` öğesidir; gizli sekme onu kısıtlar.

`getDisplayMedia` çağrısı `displaySurface: 'monitor'` ister. Bu bir tercihtir. Tarayıcı yine pencere veya sekme seçtirebilir.

Panel ve eklenti arasında **tek yakalama sahipliği** kuralı uygulanır (`lib/capture-ownership.ts`): biri çalışırken diğer yol başlatılmaz.

## Dürüst sınırlar (kodla kapanmaz)

- Windows küçültülmüş pencereyi boyamaz. Kaynak o pencereyse kare donar veya kararır. Monitörün tamamını seçmek bunu aşar.
- DRM korumalı video (Netflix, Prime, Disney+) siyah yakalanır.
- Kaynak `mute` olursa panel yeniden seçim ister. `unmute` uyarısını kaldırır.
- Yerel bir yardımcı veya Windows API’si yoktur.

## Arka plan ve kaynak matrisi (elle ölçüm tablosu)

Ölçülmemiş hiçbir hücreye tahmini değer yazılmaz; gerçek donanım/tarayıcı ölçümü yapılana kadar **ölçülmedi** kalır.

| Tarayıcı | Pencere / sekme durumu | Kaynak türü | Sayfa yolu çıkış fps | Eklenti yolu çıkış fps | Not |
|---|---|---|---|---|---|
| Chrome | Görünür sekme | Monitör | ölçülmedi | ölçülmedi | — |
| Chrome | Görünür sekme | Pencere | ölçülmedi | ölçülmedi | — |
| Chrome | Görünür sekme | Sekme | ölçülmedi | ölçülmedi | — |
| Chrome | Gizli sekme | Monitör | ölçülmedi | ölçülmedi | Worker `MediaStreamTrackProcessor` yolu |
| Chrome | Gizli sekme | Pencere | ölçülmedi | ölçülmedi | — |
| Chrome | Gizli sekme | Sekme | ölçülmedi | ölçülmedi | — |
| Chrome | Küçültülmüş pencere | Monitör | ölçülmedi | ölçülmedi | — |
| Chrome | Küçültülmüş pencere | Pencere | ölçülmedi | ölçülmedi | Windows küçültülmüş pencereyi boyamaz |
| Chrome | Küçültülmüş pencere | Sekme | ölçülmedi | ölçülmedi | — |
| Edge | Görünür sekme | Monitör | ölçülmedi | ölçülmedi | — |
| Edge | Görünür sekme | Pencere | ölçülmedi | ölçülmedi | — |
| Edge | Görünür sekme | Sekme | ölçülmedi | ölçülmedi | — |
| Edge | Gizli sekme | Monitör | ölçülmedi | ölçülmedi | — |
| Edge | Gizli sekme | Pencere | ölçülmedi | ölçülmedi | — |
| Edge | Gizli sekme | Sekme | ölçülmedi | ölçülmedi | — |
| Edge | Küçültülmüş pencere | Monitör | ölçülmedi | ölçülmedi | — |
| Edge | Küçültülmüş pencere | Pencere | ölçülmedi | ölçülmedi | — |
| Edge | Küçültülmüş pencere | Sekme | ölçülmedi | ölçülmedi | — |
| Firefox | Görünür sekme | Monitör | ölçülmedi | yok | Firefox arka plan yakalaması yok |
| Firefox | Görünür sekme | Pencere | ölçülmedi | yok | — |
| Firefox | Görünür sekme | Sekme | ölçülmedi | yok | — |
| Firefox | Gizli sekme | Monitör | ölçülmedi | yok | — |
| Firefox | Gizli sekme | Pencere | ölçülmedi | yok | — |
| Firefox | Gizli sekme | Sekme | ölçülmedi | yok | — |
| Firefox | Küçültülmüş pencere | Monitör | ölçülmedi | yok | — |
| Firefox | Küçültülmüş pencere | Pencere | ölçülmedi | yok | — |
| Firefox | Küçültülmüş pencere | Sekme | ölçülmedi | yok | — |

## Tesla araç tarayıcısı matrisi

| Ortam | Web Serial | `getDisplayMedia` | WebGPU önizleme | Bellek / kararlılık | Not |
|---|---|---|---|---|---|
| Tesla 2026.20 (Chromium 140) | yok | ölçülmedi | ölçülmedi | ölçülmedi | `lib/capabilities.ts` ile tespit ve dürüst uyarı |
| Tesla 2026.26+ (Chromium 148) | yok | ölçülmedi | ölçülmedi | ölçülmedi | `lib/capabilities.ts` ile tespit ve dürüst uyarı |
| Tesla MCU2 / MCU3 arka plan sekmesi | yok | ölçülmedi | ölçülmedi | ölçülmedi | Gerçek araç ölçümü P1.4 |
