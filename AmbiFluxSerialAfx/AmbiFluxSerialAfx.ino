#include <Adafruit_NeoPixel.h>

// ─────────────────────────────────────────────────────────────
//  AmbiFlux Serial Afx Receiver (ESP32-S3)
//  Protokol: lib/engine/protocol.ts ('Afx', 16-bit BE linear + Fletcher-3)
//  6 bayt başlık: 'A' 'f' 'x' hi(N-1) lo(N-1) (hi ^ lo ^ 0x55)
//  Yük: N * 6 bayt (ch0_hi ch0_lo ch1_hi ch1_lo ch2_hi ch2_lo)
//  Son: 3 bayt Fletcher (f1, f2, fExt != 0x41 ? fExt : 0xAA)
//
//  108 LED'lik bir kare 657 bayttır. 921600 8N1 yaklaşık 92160 bayt/s;
//  strip.show() ~3.3 ms sürerken hatta ~300 bayt daha gelir. Arduino-ESP32
//  varsayılan RX kuyruğu 256 bayttır ve bu pencereyi alamaz. Okuma, show()
//  ile aynı görevde durursa kuyruk taşar, Fletcher bozulur, şerit titrer.
//
//  Bu skeç:
//    * RX yazılım tamponunu bir tam kare + show() penceresi kadar açar
//      (setRxBufferSize, begin()'den önce).
//    * Ayrıştırmayı ayrı bir FreeRTOS görevinde tutar; show() diğer çekirdekte
//      sürerken UART okunmaya devam eder.
//    * Pikseller üç tampondadır: doldurulan, gösterilmeyi bekleyen, gösterilen.
//      Bekleyen kare varsa yenisi eskinin üzerine yazar (latest-wins).
//  Host aynı hızı lib/engine/serial.ts içinde tel süresine kilitler; burası
//  o kilit kaçırılırsa da bayt düşürmez.
// ─────────────────────────────────────────────────────────────

#if !defined(ARDUINO_ARCH_ESP32)
#error "AmbiFluxSerialAfx targets the ESP32-S3 (Arduino-ESP32). The legacy HID sketch is AmbiFluxNanoR4LampArray."
#endif

#define LED_COUNT 108
#define DATA_PIN 6
#define BAUD_RATE 921600

#define AFX_HEADER_BYTES 6
#define AFX_TRAILER_BYTES 3
// 6 + 108 * 6 + 3. Sabit, static_assert ile LED_COUNT'a bağlı.
#define AFX_FRAME_BYTES 657
// show() + güç ölçeği + zamanlama payı. 921600 8N1'de 6 ms ≈ 552 bayt.
#define SHOW_WINDOW_MS 6
#define SHOW_WINDOW_SLACK 64
#define SHOW_WINDOW_BYTES 616
// Bir tam kare artı show() sırasında gelebilecek baytlar. Varsayılan 256 değil.
#define RX_BUFFER_SIZE 1273

static_assert(AFX_FRAME_BYTES == (AFX_HEADER_BYTES + LED_COUNT * 6 + AFX_TRAILER_BYTES),
              "AFX_FRAME_BYTES must be one full Afx frame");
static_assert(SHOW_WINDOW_BYTES == (((BAUD_RATE / 10) * SHOW_WINDOW_MS) / 1000 + SHOW_WINDOW_SLACK),
              "SHOW_WINDOW_BYTES must cover the show window at 921600 8N1");
static_assert(RX_BUFFER_SIZE == (AFX_FRAME_BYTES + SHOW_WINDOW_BYTES),
              "RX buffer is one frame plus the show window");
static_assert(RX_BUFFER_SIZE >= (AFX_FRAME_BYTES + ((BAUD_RATE / 10) * 4) / 1000),
              "RX buffer must hold a frame plus 4 ms of wire bytes");
static_assert(RX_BUFFER_SIZE > 256,
              "RX buffer must be larger than the Arduino-ESP32 default");

// Güç bütçesi (mA): 5V adaptör kullanıyorsan kapasitenin %80'ini yaz (ör. 4000).
#define POWER_BUDGET_MA 1500
#define LED_FULL_WHITE_MA 60

// WS2812B is GRB on the wire. setPixelColor() still takes logical r, g, b;
// NEO_GRB is the only place that permutation happens. The host default
// colorOrder is logical "rgb" (lib/engine/order.ts). Do not set the host
// default to grb as well: that would swap red and green twice.
Adafruit_NeoPixel strip(LED_COUNT, DATA_PIN, NEO_GRB + NEO_KHZ800);

static uint8_t rxBuf[LED_COUNT * 6];
static uint8_t hdr[6];
static uint8_t hdrPos = 0;

// Üç 16-bit RGB tamponu. Okuyucu yalnız doldurur; dither show anında,
// gerçekten basılan karede çalışır (düşen bekleyen kare residual harcamaz).
// 65535 / 255 = 257. lib/engine/dither.ts stepTemporalDither16 ile aynıdır.
#define DITHER16_STEP 257
static uint16_t pix16[3][LED_COUNT * 3];
static uint16_t pixCount[3];
static int32_t ditherAcc[LED_COUNT * 3];
static uint8_t shown[LED_COUNT * 3];
static int fillIdx = 0;
static int pendingIdx = -1;
static int showingIdx = -1;
static portMUX_TYPE pixMux = portMUX_INITIALIZER_UNLOCKED;
static volatile bool readerStarted = false;

enum RxState {
  WAIT_MAGIC_A,
  WAIT_MAGIC_F,
  WAIT_MAGIC_X,
  READ_HEADER,
  READ_PAYLOAD,
  READ_TRAILER
};
static RxState rxState = WAIT_MAGIC_A;
static uint16_t frameLeds = 0;
static uint16_t payloadBytes = 0;
static uint16_t payloadPos = 0;

static uint16_t fletcher1 = 0;
static uint16_t fletcher2 = 0;
static uint16_t fletcherExt = 0;
static uint8_t fletcherPos = 0;
static uint8_t expectedTrailer[3];
static uint8_t trailerPos = 0;

// Host 16-bit gönderir. Burada 8-bite yuvarlamak ara tonu siler; residual
// zaman ortalamasını 16-bit hedefe kilitler. Tam kat (k * 257) sabit kalır.
static uint8_t stepDither16(uint16_t index, uint16_t lin16) {
  int32_t acc = ditherAcc[index] + (int32_t)lin16;
  int32_t out = acc >= 0
    ? (acc + 128) / DITHER16_STEP
    : -(((-acc) + 128) / DITHER16_STEP);
  if (out < 0) out = 0;
  else if (out > 255) out = 255;
  acc -= out * DITHER16_STEP;
  if (acc > 256) acc = 256;
  else if (acc < -256) acc = -256;
  ditherAcc[index] = acc;
  return (uint8_t)out;
}

static void publishFilled(uint16_t count) {
  pixCount[fillIdx] = count;
  portENTER_CRITICAL(&pixMux);
  if (pendingIdx >= 0) {
    // Gösterilmemiş bir kare duruyor. Yenisini yaz, eski tamponu yeniden doldur.
    const int recycle = pendingIdx;
    pendingIdx = fillIdx;
    fillIdx = recycle;
  } else {
    pendingIdx = fillIdx;
    for (int i = 0; i < 3; i++) {
      if (i != pendingIdx && i != showingIdx) {
        fillIdx = i;
        break;
      }
    }
  }
  portEXIT_CRITICAL(&pixMux);
}

static void commitFrame() {
  const uint16_t count = frameLeds;
  const int dstIdx = fillIdx;
  uint16_t *dst = pix16[dstIdx];
  for (uint16_t i = 0; i < count; i++) {
    const uint16_t off = i * 6;
    dst[i * 3] = ((uint16_t)rxBuf[off] << 8) | rxBuf[off + 1];
    dst[i * 3 + 1] = ((uint16_t)rxBuf[off + 2] << 8) | rxBuf[off + 3];
    dst[i * 3 + 2] = ((uint16_t)rxBuf[off + 4] << 8) | rxBuf[off + 5];
  }
  publishFilled(count);
}

static void resync(uint8_t byteIn) {
  rxState = (byteIn == 'A') ? WAIT_MAGIC_F : WAIT_MAGIC_A;
}

static void ingestByte(uint8_t byteIn) {
  switch (rxState) {
    case WAIT_MAGIC_A:
      if (byteIn == 'A') rxState = WAIT_MAGIC_F;
      break;

    case WAIT_MAGIC_F:
      if (byteIn == 'f') rxState = WAIT_MAGIC_X;
      else resync(byteIn);
      break;

    case WAIT_MAGIC_X:
      if (byteIn == 'x') {
        hdr[0] = 'A';
        hdr[1] = 'f';
        hdr[2] = 'x';
        hdrPos = 3;
        rxState = READ_HEADER;
      } else {
        resync(byteIn);
      }
      break;

    case READ_HEADER:
      hdr[hdrPos++] = byteIn;
      if (hdrPos == 6) {
        uint8_t expected = (uint8_t)(hdr[3] ^ hdr[4] ^ 0x55);
        uint16_t count = (((uint16_t)hdr[3] << 8) | hdr[4]) + 1U;
        if (hdr[5] == expected && count >= 1 && count <= LED_COUNT) {
          frameLeds = count;
          payloadBytes = count * 6;
          payloadPos = 0;
          fletcher1 = 0;
          fletcher2 = 0;
          fletcherExt = 0;
          fletcherPos = 0;
          rxState = READ_PAYLOAD;
        } else {
          resync(byteIn);
        }
      }
      break;

    case READ_PAYLOAD:
      rxBuf[payloadPos++] = byteIn;
      fletcherExt = (fletcherExt + (byteIn ^ fletcherPos)) % 255U;
      fletcherPos = (uint8_t)((fletcherPos + 1U) & 0xFFU);
      fletcher1 = (fletcher1 + byteIn) % 255U;
      fletcher2 = (fletcher2 + fletcher1) % 255U;
      if (payloadPos >= payloadBytes) {
        expectedTrailer[0] = (uint8_t)fletcher1;
        expectedTrailer[1] = (uint8_t)fletcher2;
        expectedTrailer[2] = (fletcherExt != 0x41U) ? (uint8_t)fletcherExt : 0xAAU;
        trailerPos = 0;
        rxState = READ_TRAILER;
      }
      break;

    case READ_TRAILER:
      if (byteIn != expectedTrailer[trailerPos]) {
        resync(byteIn);
      } else {
        trailerPos++;
        if (trailerPos >= 3) {
          commitFrame();
          rxState = WAIT_MAGIC_A;
        }
      }
      break;
  }
}

// UART'ı show() ile aynı görevde okumamak için. Yüksek öncelik, diğer çekirdek.
static void readerTask(void * /*unused*/) {
  for (;;) {
    bool any = false;
    while (Serial.available() > 0) {
      any = true;
      ingestByte((uint8_t)Serial.read());
    }
    if (!any) vTaskDelay(1);
  }
}

static int takePending() {
  int idx = -1;
  portENTER_CRITICAL(&pixMux);
  if (pendingIdx >= 0) {
    idx = pendingIdx;
    showingIdx = idx;
    pendingIdx = -1;
  }
  portEXIT_CRITICAL(&pixMux);
  return idx;
}

static void releaseShowing() {
  portENTER_CRITICAL(&pixMux);
  showingIdx = -1;
  portEXIT_CRITICAL(&pixMux);
}

static void presentFrame(int idx) {
  const uint16_t count = pixCount[idx];
  const uint16_t *src = pix16[idx];
  uint32_t totalMa = 0;

  for (uint16_t i = 0; i < count; i++) {
    const uint16_t off = i * 3;
    shown[off] = stepDither16(off, src[off]);
    shown[off + 1] = stepDither16(off + 1, src[off + 1]);
    shown[off + 2] = stepDither16(off + 2, src[off + 2]);
    totalMa += ((uint32_t)shown[off] + shown[off + 1] + shown[off + 2]) * LED_FULL_WHITE_MA / (3UL * 255UL);
  }

  for (uint16_t i = count; i < LED_COUNT; i++) {
    const uint16_t off = i * 3;
    shown[off] = 0;
    shown[off + 1] = 0;
    shown[off + 2] = 0;
    ditherAcc[off] = 0;
    ditherAcc[off + 1] = 0;
    ditherAcc[off + 2] = 0;
  }

  uint32_t scale255 = 255U;
  if (totalMa > POWER_BUDGET_MA && totalMa > 0) {
    scale255 = ((uint32_t)POWER_BUDGET_MA * 255UL) / totalMa;
  }

  for (uint16_t i = 0; i < LED_COUNT; i++) {
    const uint16_t off = i * 3;
    const uint8_t r = (uint8_t)(((uint32_t)shown[off] * scale255) / 255UL);
    const uint8_t g = (uint8_t)(((uint32_t)shown[off + 1] * scale255) / 255UL);
    const uint8_t b = (uint8_t)(((uint32_t)shown[off + 2] * scale255) / 255UL);
    strip.setPixelColor(i, r, g, b);
  }

  strip.show();
}

void setup() {
  // begin()'den önce. Çağrıdan sonra Arduino-ESP32 tamponu büyütmeyi reddeder.
  Serial.setRxBufferSize(RX_BUFFER_SIZE);
  Serial.begin(BAUD_RATE);
  strip.begin();
  strip.clear();
  strip.show();

  const BaseType_t created = xTaskCreatePinnedToCore(
    readerTask, "afx-rx", 8192, nullptr, 2, nullptr, 0);
  readerStarted = created == pdPASS;
}

void loop() {
  // Görev açılamazsa okumayı burada sürdür. show() sırasında tampon, pencere
  // kadar baytı ISR'da tutar; asıl yol üstteki görevdir.
  if (!readerStarted) {
    while (Serial.available() > 0) ingestByte((uint8_t)Serial.read());
  }

  const int idx = takePending();
  if (idx < 0) {
    delay(1);
    return;
  }
  presentFrame(idx);
  releaseShowing();
}
