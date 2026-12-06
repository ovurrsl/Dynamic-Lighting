# Yakalama sınırları

Sayfa yolu kareleri bir Worker’da okur (`MediaStreamTrackProcessor`). Sekme gizlenince bu okuma sayfanın `requestVideoFrameCallback` zamanlayıcısına bağlı değildir. API yoksa yedek, gizli bir `<video>` öğesidir; gizli sekme onu kısıtlar.

`getDisplayMedia` çağrısı `displaySurface: 'monitor'` ister. Bu bir tercihtir. Tarayıcı yine pencere veya sekme seçtirebilir.

Dürüst sınırlar, kodla kapanmaz:

- Windows küçültülmüş pencereyi boyamaz. Kaynak o pencereyse kare donar veya kararır. Monitörün tamamını seçmek bunu aşar.
- DRM korumalı video (Netflix, Prime, Disney+) siyah yakalanır.
- Kaynak `mute` olursa panel yeniden seçim ister. `unmute` uyarısını kaldırır.

Yerel bir yardımcı veya Windows API’si yoktur.
