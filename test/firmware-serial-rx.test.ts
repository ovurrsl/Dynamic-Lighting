import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { frameSize } from '#lib/engine/protocol'
import { DEFAULT_COLOR_ORDER } from '#lib/engine/order'
import { REFERENCE_STRIP_SHOW_MS, serialWireTimeMs } from '#lib/engine/serial'

const inoPath = join(dirname(fileURLToPath(import.meta.url)), '../AmbiFluxSerialAfx/AmbiFluxSerialAfx.ino')
const ino = readFileSync(inoPath, 'utf8')

function defineNumber (name: string): number {
  const match = ino.match(new RegExp(`#define ${name} (\\d+)`))
  assert.ok(match, `${name} must be a numeric #define`)
  return Number(match[1])
}

const setupBody = ino.slice(ino.indexOf('void setup()'), ino.indexOf('void loop()'))
const readerBody = ino.slice(ino.indexOf('static void readerTask'), ino.indexOf('static int takePending'))
const presentBody = ino.slice(ino.indexOf('static void presentFrame'), ino.indexOf('void setup()'))

test('the ESP32 RX buffer holds one 108-LED Afx frame plus the show() window', () => {
  const leds = defineNumber('LED_COUNT')
  const baud = defineNumber('BAUD_RATE')
  const frame = defineNumber('AFX_FRAME_BYTES')
  const windowMs = defineNumber('SHOW_WINDOW_MS')
  const slack = defineNumber('SHOW_WINDOW_SLACK')
  const windowBytes = defineNumber('SHOW_WINDOW_BYTES')
  const rx = defineNumber('RX_BUFFER_SIZE')

  assert.equal(leds, 108)
  assert.equal(baud, 921600)
  assert.equal(frame, frameSize('Afx', leds))
  assert.equal(windowBytes, Math.floor((baud / 10) * windowMs / 1000) + slack)
  assert.equal(rx, frame + windowBytes)
  // 4 ms is the rounded show() the host also uses as its floor.
  const showBytes = Math.floor((baud / 10) * REFERENCE_STRIP_SHOW_MS / 1000)
  assert.ok(rx >= frame + showBytes)
  assert.ok(rx > 256)
  assert.match(ino, /static_assert\(RX_BUFFER_SIZE > 256/)
})

test('setRxBufferSize runs before Serial.begin, and show() is not on the reader task', () => {
  const arm = setupBody.indexOf('setRxBufferSize')
  const begin = setupBody.indexOf('Serial.begin')
  assert.ok(arm >= 0 && begin > arm, 'RX buffer must be armed before begin()')
  assert.match(setupBody, /setRxBufferSize\(RX_BUFFER_SIZE\)/)
  assert.match(ino, /xTaskCreatePinnedToCore\(\s*readerTask/)
  assert.match(ino, /pix16\[3\]\[LED_COUNT \* 3\]/)
  assert.doesNotMatch(readerBody, /strip\.show\s*\(/)
  assert.match(presentBody, /strip\.show\s*\(/)
  assert.match(readerBody, /Serial\.read\s*\(/)
  assert.match(presentBody, /stepDither16\s*\(/)
  assert.doesNotMatch(readerBody, /stepDither16\s*\(/)
  assert.equal(defineNumber('DITHER16_STEP'), 257)
  assert.doesNotMatch(ino, /quantizeChannel/)
})

test('WS2812B order is NEO_GRB in both sketches and the engine default stays logical rgb', () => {
  const nano = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../AmbiFluxNanoR4LampArray/AmbiFluxNanoR4LampArray.ino'), 'utf8')
  assert.match(ino, /NEO_GRB\s*\+\s*NEO_KHZ800/)
  assert.doesNotMatch(ino, /NEO_RGB/)
  assert.match(nano, /NEO_GRB\s*\+\s*NEO_KHZ800/)
  assert.equal(DEFAULT_COLOR_ORDER, 'rgb')
})

test('a full frame takes longer on the wire than the reference strip spends in show()', () => {
  const frame = frameSize('Afx', 108)
  const wireMs = serialWireTimeMs(frame, 921600)
  assert.ok(wireMs > REFERENCE_STRIP_SHOW_MS)
  assert.ok(Math.abs(wireMs - (frame * 10 * 1000) / 921600) < 1e-9)
})
