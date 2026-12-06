#include <Adafruit_NeoPixel.h>

// ─────────────────────────────────────────────────────────────
//  AmbiFlux Serial Afx Receiver (Arduino Nano R4 / ESP32)
//  Protokol: lib/engine/protocol.ts ('Afx', 16-bit BE linear + Fletcher-3)
//  6 bayt başlık: 'A' 'f' 'x' hi(N-1) lo(N-1) (hi ^ lo ^ 0x55)
//  Yük: N * 6 bayt (ch0_hi ch0_lo ch1_hi ch1_lo ch2_hi ch2_lo)
//  Son: 3 bayt Fletcher (f1, f2, fExt != 0x41 ? fExt : 0xAA)
// ─────────────────────────────────────────────────────────────

#define LED_COUNT 108
#define DATA_PIN 6
#define BAUD_RATE 921600

// Güç bütçesi (mA): 5V adaptör kullanıyorsan kapasitenin %80'ini yaz (ör. 4000).
#define POWER_BUDGET_MA 1500
#define LED_FULL_WHITE_MA 60

Adafruit_NeoPixel strip(LED_COUNT, DATA_PIN, NEO_RGB + NEO_KHZ800);

static uint8_t rxBuf[LED_COUNT * 6];
static uint8_t hdr[6];
static uint8_t hdrPos = 0;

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

static uint8_t quantizeChannel(uint16_t lin16) {
  uint32_t rounded = (uint32_t)lin16 + 128U;
  return rounded > 65535U ? 255 : (uint8_t)(rounded >> 8);
}

static void showFrame(uint16_t count) {
  const uint16_t limit = count < LED_COUNT ? count : LED_COUNT;
  uint32_t totalMa = 0;

  for (uint16_t i = 0; i < limit; i++) {
    const uint16_t off = i * 6;
    const uint16_t c0 = ((uint16_t)rxBuf[off] << 8) | rxBuf[off + 1];
    const uint16_t c1 = ((uint16_t)rxBuf[off + 2] << 8) | rxBuf[off + 3];
    const uint16_t c2 = ((uint16_t)rxBuf[off + 4] << 8) | rxBuf[off + 5];

    const uint8_t r8 = quantizeChannel(c0);
    const uint8_t g8 = quantizeChannel(c1);
    const uint8_t b8 = quantizeChannel(c2);
    strip.setPixelColor(i, r8, g8, b8);
    totalMa += ((uint32_t)r8 + g8 + b8) * LED_FULL_WHITE_MA / (3UL * 255UL);
  }

  for (uint16_t i = limit; i < LED_COUNT; i++) {
    strip.setPixelColor(i, 0, 0, 0);
  }

  if (totalMa > POWER_BUDGET_MA && totalMa > 0) {
    const uint32_t scale255 = ((uint32_t)POWER_BUDGET_MA * 255UL) / totalMa;
    for (uint16_t i = 0; i < limit; i++) {
      uint32_t c = strip.getPixelColor(i);
      uint8_t r = (uint8_t)(((c >> 16) & 0xFF) * scale255 / 255UL);
      uint8_t g = (uint8_t)(((c >> 8) & 0xFF) * scale255 / 255UL);
      uint8_t b = (uint8_t)((c & 0xFF) * scale255 / 255UL);
      strip.setPixelColor(i, r, g, b);
    }
  }

  strip.show();
}

static void resync(uint8_t byteIn) {
  rxState = (byteIn == 'A') ? WAIT_MAGIC_F : WAIT_MAGIC_A;
}

void setup() {
  Serial.begin(BAUD_RATE);
  strip.begin();
  strip.clear();
  strip.show();
}

void loop() {
  while (Serial.available() > 0) {
    uint8_t byteIn = (uint8_t)Serial.read();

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
            showFrame(frameLeds);
            rxState = WAIT_MAGIC_A;
          }
        }
        break;
    }
  }
}
