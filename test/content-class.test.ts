import assert from 'node:assert/strict'
import test from 'node:test'

import { heuristicClassify } from '#lib/content-class'

function fill (width: number, height: number, paint: (x: number, y: number) => [number, number, number]): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y)
      const i = (y * width + x) * 4
      rgba[i] = r
      rgba[i + 1] = g
      rgba[i + 2] = b
      rgba[i + 3] = 255
    }
  }
  return rgba
}

test('letterbox is film, a saturated noisy frame is a game, a grey frame is a desktop', () => {
  const film = fill(32, 18, (_x, y) => y < 3 || y > 14 ? [0, 0, 0] : [180, 40, 40])
  assert.equal(heuristicClassify(film, 32, 18), 'film')

  const game = fill(32, 18, (x, y) => [(x * 40) % 255, (y * 80) % 255, 255])
  assert.equal(heuristicClassify(game, 32, 18), 'game')

  const desktop = fill(32, 18, () => [40, 42, 46])
  assert.equal(heuristicClassify(desktop, 32, 18), 'browser-desktop')
})
