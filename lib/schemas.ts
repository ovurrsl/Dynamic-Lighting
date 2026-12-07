import { z } from 'zod'

z.config({ jitless: true })

import { TEMPERATURE_MAX, TEMPERATURE_MIN } from '#lib/engine/adjust'
import { BORDER_MODES } from '#lib/engine/border'
import { CORNERS } from '#lib/engine/layout'
import { COLOR_ORDERS } from '#lib/engine/order'
import { SAMPLE_MODES } from '#lib/engine/sample'
import { SMOOTHING_COLOR_SPACES } from '#lib/engine/smooth'

/**
 * Request & document validation.
 *
 * Zod's object schema strips unknown keys only when they are not declared;
 * `.strict()` rejects them. A client sending a field we do not understand
 * gets told.
 */

export const updatesQuery = z.object({
  channel: z.enum(['stable', 'beta']).default('stable')
})

const cornerSchema = z.enum(CORNERS as unknown as [string, ...string[]])
const colorOrderSchema = z.enum(COLOR_ORDERS as unknown as [string, ...string[]])
const sampleModeSchema = z.enum(SAMPLE_MODES as unknown as [string, ...string[]])
const smoothingModeSchema = z.enum(['linear', 'decay', 'asymmetric'])
const smoothingColorSpaceSchema = z.enum(SMOOTHING_COLOR_SPACES as unknown as [string, ...string[]])
const borderModeSchema = z.enum(BORDER_MODES as unknown as [string, ...string[]])

const keystonePointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite()
}).strict()

const keystoneSchema = z.object({
  topLeft: keystonePointSchema,
  topRight: keystonePointSchema,
  bottomRight: keystonePointSchema,
  bottomLeft: keystonePointSchema
}).strict()

const classicLayoutSchema = z.object({
  kind: z.literal('classic'),
  top: z.number().int().nonnegative(),
  right: z.number().int().nonnegative(),
  bottom: z.number().int().nonnegative(),
  left: z.number().int().nonnegative(),
  depthTopBottom: z.number().finite(),
  depthLeftRight: z.number().finite(),
  start: cornerSchema,
  clockwise: z.boolean(),
  offset: z.number().int().optional(),
  overlap: z.number().finite().optional(),
  edgeGap: z.number().finite().optional(),
  aspectRatio: z.number().finite().optional(),
  keystone: keystoneSchema.optional(),
  gap: z.object({
    position: z.number().int().nonnegative(),
    length: z.number().int().nonnegative()
  }).strict().optional()
}).strict()

const matrixLayoutSchema = z.object({
  kind: z.literal('matrix'),
  columns: z.number().int().min(1),
  rows: z.number().int().min(1),
  cabling: z.enum(['snake', 'parallel']),
  direction: z.enum(['horizontal', 'vertical']),
  start: cornerSchema,
  gap: z.object({
    top: z.number().finite().optional(),
    right: z.number().finite().optional(),
    bottom: z.number().finite().optional(),
    left: z.number().finite().optional()
  }).strict().optional()
}).strict()

export const cropRectSchema = z.object({
  xMin: z.number().finite().min(0).max(1),
  xMax: z.number().finite().min(0).max(1),
  yMin: z.number().finite().min(0).max(1),
  yMax: z.number().finite().min(0).max(1)
}).strict().refine(
  (c) => c.xMax - c.xMin >= 0.01 && c.yMax - c.yMin >= 0.01,
  { message: 'Kırpma alanı en az 0.01 genişlik ve yükseklikte olmalıdır.' }
)

export const engineConfigSchema = z.object({
  layout: z.discriminatedUnion('kind', [classicLayoutSchema, matrixLayoutSchema]),
  blacklist: z.array(
    z.object({
      start: z.number().int().nonnegative(),
      length: z.number().int().min(1)
    }).strict()
  ).default([]),
  colorOrder: z.object({
    order: colorOrderSchema,
    overrides: z.record(z.string(), colorOrderSchema).optional()
  }).strict().default({ order: 'rgb' }),
  sampleMode: sampleModeSchema.optional(),
  smoothing: z.object({
    mode: smoothingModeSchema.optional(),
    settlingMs: z.number().finite().min(0).max(5000).optional(),
    decay: z.number().finite().min(1).max(50).optional(),
    dither: z.boolean().optional(),
    colorSpace: smoothingColorSpaceSchema.optional()
  }).strict().optional(),
  border: z.object({
    enabled: z.boolean().optional(),
    mode: borderModeSchema.optional(),
    threshold: z.number().finite().min(0).max(0.5).optional(),
    blurRemovePx: z.number().int().min(0).max(32).optional()
  }).strict().optional(),
  adjustment: z.object({
    saturationGain: z.number().finite().min(0).max(5).optional(),
    brightnessGain: z.number().finite().min(0).max(5).optional(),
    taper: z.number().finite().min(0.5).max(3).optional(),
    brightness: z.number().finite().min(0).max(100).optional(),
    temperature: z.number().finite().min(TEMPERATURE_MIN).max(TEMPERATURE_MAX).optional(),
    backlightThreshold: z.number().finite().min(0).max(100).optional(),
    backlightColored: z.boolean().optional()
  }).strict().optional(),
  crop: cropRectSchema.optional()
}).strict()

export const versionedPresetPayloadSchema = z.object({
  version: z.literal(2),
  config: engineConfigSchema
}).strict()

export const presetExportEntrySchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(120),
  updatedAt: z.string().min(1).optional(),
  version: z.literal(2),
  config: engineConfigSchema
}).strict()

export const presetExportDocumentSchema = z.object({
  version: z.literal(2),
  exportedAt: z.string().min(1),
  presets: z.array(presetExportEntrySchema).min(1)
}).strict()

export function isSafeSameOriginPath (rawPath: string): boolean {
  if (rawPath.length === 0 || !rawPath.startsWith('/') || rawPath.startsWith('//')) return false
  for (let i = 0; i < rawPath.length; i++) {
    const code = rawPath.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return false
  }
  const pathOnly = rawPath.split(/[?#]/, 1)[0] ?? ''
  if (pathOnly.length === 0 || pathOnly.startsWith('//')) return false
  let decoded: string
  try {
    decoded = decodeURIComponent(pathOnly)
  } catch {
    return false
  }
  if (!decoded.startsWith('/') || decoded.startsWith('//')) return false
  for (let i = 0; i < decoded.length; i++) {
    const code = decoded.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return false
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded.slice(1))) return false
  if (pathOnly.split('/').some((seg) => seg === '..')) return false
  if (decoded.split('/').some((seg) => seg === '..')) return false
  return true
}

export const firmwareManifestPartSchema = z.object({
  path: z.string().refine(isSafeSameOriginPath, { message: 'Güvensiz veya geçersiz firmware yolu.' }),
  offset: z.number().int().nonnegative()
}).strict()

export const firmwareManifestSchema = z.object({
  version: z.string().min(1),
  board: z.string().min(1),
  parts: z.array(firmwareManifestPartSchema).min(1)
}).strict()
