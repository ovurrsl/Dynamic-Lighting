import type { LayoutConfig } from '#lib/engine/config'
import { LAYOUT_DEFAULTS } from '#lib/engine/layout'

/**
 * How a layout is drawn. Separate from the component that draws it so it can be
 * tested without a DOM: these two functions are where a matrix would silently
 * be framed as 16:9, or where the hue ramp would divide by zero on an empty
 * strip, and both are cheaper to pin down here than to notice on screen.
 */

/** Width / height to frame the layout at, so every preview frames it the same. */
export function frameAspect (layout: LayoutConfig): number {
  if (layout.kind === 'matrix') {
    const columns = Number.isFinite(layout.columns) ? Math.max(layout.columns, 1) : 1
    const rows = Number.isFinite(layout.rows) ? Math.max(layout.rows, 1) : 1
    return columns / rows
  }
  const given = layout.aspectRatio ?? LAYOUT_DEFAULTS.aspectRatio
  // A zero, negative or non-finite ratio would make the drawing height zero, flip it, or produce NaN.
  return Number.isFinite(given) && given > 0 ? given : LAYOUT_DEFAULTS.aspectRatio
}

/**
 * Wire order through the hue wheel: 0 red, rising to magenta at the last LED.
 * It makes the two things that are genuinely hard to get right - where the strip
 * starts and which way it runs - readable at a glance instead of countable.
 *
 * Stops at 300 rather than 360 so the last LED never has the same hue as the
 * first, which would hide exactly the mistake this is meant to show.
 */
export function wireOrderColor (index: number, count: number): string {
  const hue = count > 1 ? (index / count) * 300 : 0
  return `hsl(${hue} 85% 55% / 0.75)`
}

function clampByte (value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(255, Math.round(value)))
}

/**
 * Parses a preview CSS colour string (`#rrggbb`, `#rgb`, `rgb(r g b)` or
 * `rgb(r, g, b)`) into 8-bit RGB channels for WebGPU/WebGL2/Canvas 2D.
 */
export function parsePreviewColor (input: string): [number, number, number] {
  const trimmed = input.trim()
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1)
    if (hex.length === 3) {
      const r = Number.parseInt(hex[0]! + hex[0]!, 16)
      const g = Number.parseInt(hex[1]! + hex[1]!, 16)
      const b = Number.parseInt(hex[2]! + hex[2]!, 16)
      return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) ? [r, g, b] : [0, 0, 0]
    }
    if (hex.length >= 6) {
      const n = Number.parseInt(hex.slice(0, 6), 16)
      if (Number.isFinite(n)) return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    }
    return [0, 0, 0]
  }
  const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(trimmed)
  if (match !== null) {
    return [clampByte(Number(match[1])), clampByte(Number(match[2])), clampByte(Number(match[3]))]
  }
  return [0, 0, 0]
}
