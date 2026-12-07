'use client'

import { useEffect } from 'react'

import { readLocalPresets } from '#lib/local-presets'
import { registerAmbiFluxWebMcpTools, type NavigatorWithModelContext } from '#lib/webmcp'

/**
 * Registers AmbiFlux WebMCP tools on page load when the browser exposes
 * `navigator.modelContext.registerTool()`. Renders nothing into the DOM.
 */
export function WebMcpTools () {
  useEffect(() => {
    if (typeof navigator === 'undefined') return
    return registerAmbiFluxWebMcpTools(navigator as NavigatorWithModelContext, {
      listPresets: () => {
        try {
          return readLocalPresets()
        } catch {
          return []
        }
      }
    })
  }, [])

  return null
}
