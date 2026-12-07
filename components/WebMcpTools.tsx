'use client'

import { useEffect } from 'react'

import {
  registerAmbiFluxWebMcpTools,
  type NavigatorWithModelContext,
  type WebMcpPresetSummary
} from '#lib/webmcp'

function readStoredPresetSummaries (): WebMcpPresetSummary[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem('ambiflux.presets')
    if (raw === null || raw === '') return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const out: WebMcpPresetSummary[] = []
    for (const entry of parsed) {
      if (
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { id?: unknown }).id === 'string' &&
        typeof (entry as { name?: unknown }).name === 'string'
      ) {
        const updatedAt = (entry as { updatedAt?: unknown }).updatedAt
        out.push({
          id: (entry as { id: string }).id,
          name: (entry as { name: string }).name,
          ...(typeof updatedAt === 'string' ? { updatedAt } : {})
        })
      }
    }
    return out
  } catch {
    return []
  }
}

/**
 * Registers AmbiFlux WebMCP tools on page load when the browser exposes
 * `navigator.modelContext.registerTool()`. Renders nothing into the DOM.
 */
export function WebMcpTools () {
  useEffect(() => {
    if (typeof navigator === 'undefined') return
    return registerAmbiFluxWebMcpTools(navigator as NavigatorWithModelContext, {
      listPresets: readStoredPresetSummaries
    })
  }, [])

  return null
}
