# AmbiFlux `Afx` Seri Protokolü ve Çekirdek Sınırı (`P2.1`)

Bu tek sayfalık belirtim, AmbiFlux ana bilgisayarı (`lib/engine/protocol.ts`) ile ESP32-S3 alıcısı (`AmbiFluxSerialAfx/AmbiFluxSerialAfx.ino`) arasındaki **`Afx`** tel protokolünü, UART zamanlamasını, 16-bit zamansal dither sözleşmesini ve gelecekteki HDMI ürünü için paylaşılan çekirdek sınırını (`lib/engine/frame-source.ts`) tanımlar.

---

## 1. Tel Çerçeve Biçimi (`Afx` ve Uyumlu Kardeş Türler)

Tüm çerçeveler aynı **6 baytlık başlığı** paylaşır; LED sayısı $N \in [1, 65536]$ telde $N - 1$ (16-bit big-endian) olarak taşınır (0 LED ifade edilemez):

| Bayt Ofseti | Alan | Değer / Formül | Açıklama |
|---|---|---|---|
| `0..2` | `magic[3]` | `0x41 0x66 0x78` (`"Afx"`) | Çerçeve türü belirteci |
| `3` | `countHi` | `(N - 1) >> 8` | LED sayısının üst baytı |
| `4` | `countLo` | `(N - 1) & 0xff` | LED sayısının alt baytı |
| `5` | `check` | `countHi ^ countLo ^ 0x55` | Başlık bütünlük XOR baytı |
| `6 .. 6 + 6N - 1` | `payload` | `N × 6` bayt (BE `uint16`) | LED başına 3 kanal × 16-bit doğrusal ışık `[0, 65535]` |
| `6 + 6N .. 8 + 6N` | `trailer[3]` | `[f1, f2, escapedExt]` | Yalnız `payload` üzerinden 3 baytlık Fletcher toplamı |

- **Toplam çerçeve uzunluğu:** `frameSize('Afx', N) = 6 + 6 * N + 3` bayt. Referans 108 LED şerit için: $6 + 648 + 3 = 657$ bayt.
- **Kardeş biçimler (`lib/engine/protocol.ts`):**
  - `Ada` (`0x41 0x64 0x61`): $N \times 3$ bayt 8-bit, son ek yok (eski Adalight uyumluluğu).
  - `Awa` (`0x41 0x77 0x61`): $N \times 3$ bayt 8-bit + 3 bayt Fletcher son eki.
  - `AwA` (`0x41 0x77 0x41`): $N \times 3$ bayt 8-bit + 4 kalibrasyon baytı (`limit, red, green, blue`, sağlama toplamına dahildir) + 3 bayt Fletcher son eki.
  - `Afx` (`0x41 0x66 0x78`): Doğrusal ışık `[0, 1]` uzayının karanlık ucundaki bantlaşmayı önlemek için kanal başına **16-bit big-endian doğrusal** değer (`encodeLinear16`) taşır.

### Renk Sırası (RGB vs GRB)

- Ana bilgisayar varsayılanı mantıksal **`rgb`** sırasıdır (`lib/engine/order.ts`, `DEFAULT_COLOR_ORDER = 'rgb'`).
- WS2812B şerit tel permütasyonu firmware tarafında `Adafruit_NeoPixel(..., NEO_GRB + NEO_KHZ800)` ile yapılır; `colorOrder` yalnızca kablolaması farklı şeritler için panelden değiştirilir (ikisini birden `grb` yapmak kırmızı ile yeşili iki kez takas eder).

---

## 2. Fletcher256-Wrap Sağlama Toplamı ve Yeniden Eşitleme

Son ek **yalnızca yük baytları** üzerinden hesaplanır (6 baytlık başlık kendi XOR baytıyla korunur ve Fletcher’a katılmaz):

```text
fletcher1 = 0, fletcher2 = 0, fletcherExt = 0, position = 0   // position: uint8_t
for each payload byte b:
  fletcherExt = (fletcherExt + (b ^ position)) % 255
  position    = (position + 1) & 0xff                          // 256'da sarmalanır!
  fletcher1   = (fletcher1 + b) % 255
  fletcher2   = (fletcher2 + fletcher1) % 255

trailer[0] = fletcher1
trailer[1] = fletcher2
trailer[2] = (fletcherExt !== 0x41) ? fletcherExt : 0xaa       // 'A' kaçışı
```

- **Kritik 256 sarmalama kuralı:** `position` bir `uint8_t` sayaçtır ve **256 baytta 0’a döner** (`& 0xff`). 108 LED’li bir `Awa` (324 bayt) veya `Afx` (648 bayt) yükü 256 sarmalamasını her karede geçer; `size_t` kullanan bir alıcı 256. bayttan itibaren her kareyi reddeder.
- **Asimetrik `0x41` kaçışı:** Son ekin 3. baytı ham `0x41` (`'A'`) çıktığında telde `0xaa` gönderilir ki tarayıcı bir sonraki çerçeve başlığını yanlış yakalamasın. Alıcı çözme yapmaz, kaçışlı değeri yeniden hesaplayıp karşılaştırır (`fletcher1` ve `fletcher2` ham `0x41` olabilir).
- **Yeniden eşitleme (`resync`):** Sihir, başlık XOR, `maxLeds` veya son ek baytlarından biri eşleşmezse başarısız olan bayt `b` atılmaz; `b === 0x41` ise durum doğrudan `MAGIC1`’e, değilse `MAGIC0`’a döner (`"AAfx..."` akışında kare kaybını önler).

---

## 3. Zamanlama, UART Tamponlama ve 16-bit Zamansal Dither

| Parametre | Değer | Kaynak / Gerekçe |
|---|---|---|
| Seri hız | **`921600` baud (`8N1`)** | ~`92.160` bayt/s (`1200` baud bootloader dokunuşundan kaçınılır) |
| 108 LED `Afx` tel süresi | **`~7.13 ms`** (`657 × 10 / 921600`) | `serialWireTimeMs(657, 921600)` (`lib/engine/serial.ts`) |
| `strip.show()` penceresi | **`~3.3 ms`** (host alt sınırı `4 ms`) | `REFERENCE_STRIP_SHOW_MS = 4` |
| Gönderici adımlama | Tek uçuşta **latest-wins** (kuyruk yok) | Uçuşta veya `max(telSüresi, 4 ms)` dolmadan gelen kare sayılır ve düşürülür |
| ESP32-S3 RX tamponu | **`1273` bayt** (`657 + 616`) | `Serial.setRxBufferSize(1273)`, `Serial.begin(921600)` öncesi (`AmbiFluxSerialAfx.ino`) |
| Çekirdek paylaşımı | Çekirdek 0: `readerTask`, Çekirdek 1: `strip.show()` | Üçlü 16-bit tampon (`pix16[3]`), bekleyen kare varsa yenisi eskisinin üzerine yazar |
| 16-bit zamansal dither | `DITHER16_STEP = 257` (`65535 / 255`) | `stepTemporalDither16` / `stepDither16`: yalnızca gerçekten gösterilen karede çalışır; `smoothing.dither === false` iken host `k × 257` basamaklarına kilitler (`encodeLinear16Snapped8`) |

---

## 4. Gelecek HDMI Ürünü İçin Paylaşılan Çekirdek Sınırı (`FrameSource`)

`lib/engine/` dizini **tamamen saf TypeScript**tir (`eslint.config.mjs` ve `test/engine-boundary.test.ts` DOM, `window`, `document`, `chrome`, `navigator`, `OffscreenCanvas`, `AudioContext`, `fetch` ve `react`/`next` içe aktarmalarını derleme/testte yasaklar).

- **Sözleşme (`lib/engine/frame-source.ts`):**
  - `CapturedFrame`: `{ width, height, rgba: Uint8ClampedArray | Uint8Array, timestampMs }`
  - `FrameSource`: `start()`, `stop()`, `isRunning()`, `subscribe(listener: (frame: CapturedFrame) => void): () => void`
- **Ayrım:**
  - Bu depoda HDMI yakalama kartı, yerel sürücü veya arayüz kodu **bulunmaz** (`docs/roadmap.md` Değişmez Karar 4).
  - Tarayıcı yolu `createDisplayFrameSource` (`lib/browser-capture.ts`) ile `FrameSource` uygular; gelecekteki HDMI ürünü aynı `lib/engine/` (düzen, örnekleme, siyah kenar, yumuşatma, renk sırası, `PriorityMuxer`, `protocol.ts`, `dither.ts`) ve `Afx` tel protokolünü doğrudan tüketir.

---

## 5. Bayt Düzeyinde Doğrulanmış Test Vektörleri

Aşağıdaki tüm vektörler `lib/engine/protocol.ts`, `lib/light.ts` ve `test/engine-protocol.test.ts` ile birebir doğrulanmıştır:

| Senaryo | Girdi / Açıklama | Tam Tel Baytları (Hex) |
|---|---|---|
| **1 LED Saf Kırmızı (`Afx`)** | `N = 1`, `R = 65535, G = 0, B = 0` (`ff ff 00 00 00 00`) | `41 66 78 00 00 55 ff ff 00 00 00 00 00 00 0d` |
| **1 LED Siyah / Kapatma (`Afx`)** | `N = 1`, `R = G = B = 0` | `41 66 78 00 00 55 00 00 00 00 00 00 00 00 0f` |
| **1 LED Karanlık Uç (`0.001` doğrusal)** | `encodeLinear16([0.001, 0.001, 0.001])` → kod `66` (`0x0042`) | `41 66 78 00 00 55 00 42 00 42 00 42 c6 54 d1` |
| **Başlık `N = 108` (Referans Şerit)** | `N - 1 = 107` (`0x006b`), `0x00 ^ 0x6b ^ 0x55 = 0x3e` | Başlık: `41 66 78 00 6b 3e` · Siyah son ek: `00 00 00` (toplam `657` bayt) |
| **Başlık `N = 256` / `N = 257`** | `N - 1 = 255` (`0x00ff`) ve `256` (`0x0100`) | `41 66 78 00 ff aa` ve `41 66 78 01 00 54` |
| **Fletcher Temel Vektör (`[1, 2, 3]`)** | `f1=6, f2=10, ext=(1^0)+(2^1)+(3^2)=5` | `06 0a 05` |
| **Fletcher `0x41 -> 0xAA` Kaçışı** | Yük `[0x41, 0x01, 0x02]` (`rawExt = 0x41`) | `44 c7 aa` |
| **256 Sarmalama Doğrulaması (324 sıfır bayt)** | 108 LED 3-bayt `Awa` sıfır yükü (`[0..255]` + `[0..67]`) | `[0x00, 0x00, 0xee]` (`238`; sarmalamasız hata `51` olurdu) |
