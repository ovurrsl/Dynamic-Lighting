'use client'

import { useId } from 'react'

import type { LedRect } from '#lib/engine/types'

function clampByte01 (v: number): number {
  return Number.isFinite(v) ? v : 0
}

/**
 * The strip's geometry, drawn once and shared.
 *
 * Both places that show the strip - the layout editor and the colour card's
 * preview - draw it from the SAME rectangles the engine samples, so neither can
 * be right while the other is wrong. Before this existed the colour preview
 * hard-coded 35/19/35/19 while claiming to show the rig "as it is physically
 * wired", which stopped being true the moment the layout became configurable.
 *
 * `colorAt` is what the two callers differ in: the editor ramps hue along wire
 * order to show where the strip starts and which way it runs, the colour card
 * paints every LED the chosen colour.
 */
export function LedFrame ({
  rects,
  aspectRatio,
  colorAt,
  outlineFirst = false,
  glow = false,
  showDirectionOverlay = false,
  highlightedIndex = null,
  onSelectLed,
  label
}: {
  rects: LedRect[]
  aspectRatio: number
  colorAt: (index: number, count: number) => string
  /** Ring LED 0, so the wire's entry point is visible without counting. */
  outlineFirst?: boolean
  /** Adds a blurred copy behind the LEDs, so they read as light rather than paint. */
  glow?: boolean
  /** Shows front-view edge labels, LED 0 badge, and wire direction arrow. */
  showDirectionOverlay?: boolean
  /** Highlights a specific LED index (e.g. Single LED calibration mode). */
  highlightedIndex?: number | null
  /** Optional click handler on individual LED cells (e.g. click-to-set LED 0). */
  onSelectLed?: (index: number) => void
  label: string
}) {
  const width = 1000
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 16 / 9
  const height = Math.max(1, Math.round(width / safeAspect))
  const count = rects.length
  // Two frames on one page would otherwise share a filter/marker id, and the
  // second would silently take the first one's definitions.
  const baseId = useId()
  const blur = `${baseId}-glow`
  const arrowId = `${baseId}-arrow`

  const cells: Array<{
    at: number
    x: number
    y: number
    w: number
    h: number
    fill: string
  }> = []

  for (let at = 0; at < count; at += 1) {
    const rect = rects[at]
    if (rect === undefined) continue
    const w = (rect.xMax - rect.xMin) * width
    const h = (rect.yMax - rect.yMin) * height
    // A blacklisted LED is a zero-area rectangle on purpose: it keeps its wire
    // index, because every later LED's position depends on it.
    if (w <= 0 || h <= 0) continue
    cells.push({
      at,
      x: rect.xMin * width,
      y: rect.yMin * height,
      w,
      h,
      fill: colorAt(at, count)
    })
  }

  const firstCell = cells.find((c) => c.at === 0) ?? cells[0]
  const nextCell =
    cells.find((c) => c.at === 1) ??
    cells.find((c) => c.at === 2) ??
    cells[1]

  let arrowCoords: { x1: number; y1: number; x2: number; y2: number; cx: number; cy: number } | null = null
  if (showDirectionOverlay && cells.length >= 2 && firstCell !== undefined && nextCell !== undefined) {
    const x1 = clampByte01(firstCell.x + firstCell.w * 0.5)
    const y1 = clampByte01(firstCell.y + firstCell.h * 0.5)
    let target = nextCell
    let dx = target.x + target.w * 0.5 - x1
    let dy = target.y + target.h * 0.5 - y1
    let dist = Math.hypot(dx, dy)
    if (dist < 4) {
      const third = cells.find((c) => c.at === 2) ?? cells[2]
      if (third !== undefined) {
        target = third
        dx = target.x + target.w * 0.5 - x1
        dy = target.y + target.h * 0.5 - y1
        dist = Math.hypot(dx, dy)
      }
    }
    if (dist >= 2) {
      const ux = dx / dist
      const uy = dy / dist
      const len = Math.max(dist * 1.4, 65)
      arrowCoords = {
        cx: x1,
        cy: y1,
        x1: x1 + ux * 16,
        y1: y1 + uy * 16,
        x2: Math.max(12, Math.min(width - 12, x1 + ux * len)),
        y2: Math.max(12, Math.min(height - 12, y1 + uy * len))
      }
    }
  }

  return (
    <svg
      aria-label={label}
      className="w-full rounded-lg bg-black/80"
      role="img"
      viewBox={`0 0 ${width} ${height}`}
    >
      {(glow || arrowCoords !== null) && (
        <defs>
          {glow && (
            <filter id={blur}>
              <feGaussianBlur stdDeviation={14} />
            </filter>
          )}
          {arrowCoords !== null && (
            <marker
              id={arrowId}
              markerHeight={7}
              markerWidth={7}
              orient="auto-start-reverse"
              refX={6}
              refY={3.5}
            >
              <polygon fill="#ffffff" points="0 0, 7 3.5, 0 7" />
            </marker>
          )}
        </defs>
      )}
      <rect
        fill="none"
        height={height - 2}
        stroke="rgb(255 255 255 / 0.18)"
        strokeWidth={2}
        width={width - 2}
        x={1}
        y={1}
      />
      {/*
        The blur goes BEHIND a crisp copy; blurring the LEDs themselves would
        spread them out instead of making them glow. Omit <title> nodes inside
        the decorative aria-hidden layer so the DOM and accessibility tree stay lean.
      */}
      {glow && (
        <g aria-hidden filter={`url(#${blur})`} opacity={0.9}>
          {cells.map((cell) => (
            <rect
              fill={cell.fill}
              height={cell.h}
              key={cell.at}
              stroke="none"
              width={cell.w}
              x={cell.x}
              y={cell.y}
            />
          ))}
        </g>
      )}
      <g>
        {cells.map((cell) => {
          const isFirst = outlineFirst && cell.at === 0
          const isHighlighted = highlightedIndex !== null && highlightedIndex === cell.at
          const titleText = onSelectLed !== undefined
            ? `LED ${cell.at}${cell.at === 0 ? ' (Başlangıç)' : ' — Başlangıç (LED 0) yapmak için tıklayın'}`
            : `LED ${cell.at}`
          return (
            <rect
              className={onSelectLed !== undefined ? 'cursor-pointer' : undefined}
              fill={cell.fill}
              height={cell.h}
              key={cell.at}
              stroke={
                isHighlighted
                  ? '#fde047'
                  : isFirst
                    ? 'white'
                    : 'rgb(255 255 255 / 0.12)'
              }
              strokeWidth={isHighlighted ? 4 : isFirst ? 3 : 1}
              width={cell.w}
              x={cell.x}
              y={cell.y}
              onClick={onSelectLed !== undefined ? () => onSelectLed(cell.at) : undefined}
            >
              <title>{titleText}</title>
            </rect>
          )
        })}
      </g>
      {showDirectionOverlay && cells.length >= 2 && (
        <g aria-hidden className="pointer-events-none select-none">
          <text
            fill="rgb(255 255 255 / 0.45)"
            fontSize={22}
            fontWeight={600}
            textAnchor="middle"
            x={width * 0.5}
            y={height * 0.5}
          >
            Önden bakış (ekrana bakarken)
          </text>
          <text
            fill="rgb(255 255 255 / 0.38)"
            fontSize={16}
            fontWeight={500}
            textAnchor="middle"
            x={width * 0.5}
            y={height * 0.16}
          >
            Üst
          </text>
          <text
            fill="rgb(255 255 255 / 0.38)"
            fontSize={16}
            fontWeight={500}
            textAnchor="end"
            x={width * 0.90}
            y={height * 0.5}
          >
            Sağ
          </text>
          <text
            fill="rgb(255 255 255 / 0.38)"
            fontSize={16}
            fontWeight={500}
            textAnchor="middle"
            x={width * 0.5}
            y={height * 0.86}
          >
            Alt
          </text>
          <text
            fill="rgb(255 255 255 / 0.38)"
            fontSize={16}
            fontWeight={500}
            textAnchor="start"
            x={width * 0.10}
            y={height * 0.5}
          >
            Sol
          </text>
          {arrowCoords !== null && (
            <>
              <line
                markerEnd={`url(#${arrowId})`}
                stroke="#ffffff"
                strokeLinecap="round"
                strokeOpacity={0.95}
                strokeWidth={3.5}
                x1={arrowCoords.x1}
                x2={arrowCoords.x2}
                y1={arrowCoords.y1}
                y2={arrowCoords.y2}
              />
              <circle
                cx={arrowCoords.cx}
                cy={arrowCoords.cy}
                fill="#ffffff"
                r={14}
                stroke="#09090b"
                strokeWidth={2.5}
              />
              <text
                dominantBaseline="central"
                fill="#09090b"
                fontSize={15}
                fontWeight={800}
                textAnchor="middle"
                x={arrowCoords.cx}
                y={arrowCoords.cy}
              >
                0
              </text>
            </>
          )}
        </g>
      )}
    </svg>
  )
}
