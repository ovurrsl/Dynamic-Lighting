import {
  CONTACT_EMAIL,
  GITHUB_REPO_URL,
  PUBLIC_PAGES,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_URL
} from '#data/site'
import { APP_VERSION } from '#data/version'

export interface WebMcpInputSchema {
  type: 'object'
  properties?: Record<string, Record<string, unknown>>
  required?: readonly string[]
  additionalProperties?: boolean
}

export interface WebMcpTool {
  name: string
  description: string
  inputSchema: WebMcpInputSchema
  execute: (args: Record<string, unknown>) => Promise<unknown> | unknown
}

export interface ModelContextLike {
  registerTool?: (tool: WebMcpTool) => void
  unregisterTool?: (name: string) => void
}

export interface NavigatorWithModelContext {
  modelContext?: ModelContextLike
}

export interface WebMcpPresetSummary {
  id: string
  name: string
  updatedAt?: string
}

export interface WebMcpToolHandlers {
  fetchMarkdown?: (path: string) => Promise<string>
  listPresets?: () => WebMcpPresetSummary[]
}

const SUPPORTED_MARKDOWN_PATHS = new Set<string>(PUBLIC_PAGES.map((page) => page.path))

async function defaultFetchMarkdown (path: string): Promise<string> {
  const response = await fetch(`/api/markdown?path=${encodeURIComponent(path)}`, {
    headers: { accept: 'text/markdown' }
  })
  if (!response.ok) {
    throw new Error(`Markdown endpoint returned HTTP ${response.status}`)
  }
  return response.text()
}

/**
 * Builds the WebMCP tool definitions exposed via `navigator.modelContext.registerTool`
 * so in-browser agents can inspect AmbiFlux metadata, fetch clean Markdown docs,
 * or read locally saved monitor profiles without scraping DOM markup.
 */
export function createAmbiFluxWebMcpTools (handlers: WebMcpToolHandlers = {}): WebMcpTool[] {
  const fetchMarkdown = handlers.fetchMarkdown ?? defaultFetchMarkdown
  const listPresets = handlers.listPresets ?? (() => [])

  return [
    {
      name: 'ambiflux_get_site_info',
      description: 'Returns AmbiFlux application metadata, public page paths, and contact details.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false
      },
      execute: () => ({
        name: SITE_NAME,
        version: APP_VERSION,
        description: SITE_DESCRIPTION,
        url: SITE_URL,
        contactEmail: CONTACT_EMAIL,
        repository: GITHUB_REPO_URL,
        pages: PUBLIC_PAGES.map((page) => ({
          path: page.path,
          title: page.title,
          description: page.description
        }))
      })
    },
    {
      name: 'ambiflux_get_markdown',
      description: 'Fetches the concise Markdown representation of a public AmbiFlux page.',
      inputSchema: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            enum: ['/', '/about', '/contact', '/terms'],
            description: 'Public page path to retrieve as Markdown.'
          }
        },
        required: ['path'],
        additionalProperties: false
      },
      execute: async (args) => {
        const rawPath = typeof args?.path === 'string' ? args.path.trim() : '/'
        const path = SUPPORTED_MARKDOWN_PATHS.has(rawPath) ? rawPath : '/'
        const markdown = await fetchMarkdown(path)
        return { path, markdown }
      }
    },
    {
      name: 'ambiflux_get_presets',
      description: 'Lists locally saved monitor ambilight profiles stored in this browser.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false
      },
      execute: () => {
        const presets = listPresets().map((preset) => ({
          id: preset.id,
          name: preset.name,
          ...(preset.updatedAt === undefined ? {} : { updatedAt: preset.updatedAt })
        }))
        return {
          count: presets.length,
          presets
        }
      }
    }
  ]
}

/**
 * Registers AmbiFlux tools with `navigator.modelContext.registerTool()` when
 * supported by the browser/agent host, returning an unregister callback.
 */
export function registerAmbiFluxWebMcpTools (
  nav: NavigatorWithModelContext | undefined,
  handlers: WebMcpToolHandlers = {}
): () => void {
  const modelContext = nav?.modelContext
  if (modelContext === undefined || typeof modelContext.registerTool !== 'function') {
    return () => {}
  }

  const tools = createAmbiFluxWebMcpTools(handlers)
  const registeredNames: string[] = []

  for (const tool of tools) {
    try {
      modelContext.registerTool(tool)
      registeredNames.push(tool.name)
    } catch {
      // Ignore duplicate registration errors across hot reloads.
    }
  }

  return () => {
    if (typeof modelContext.unregisterTool !== 'function') return
    for (const name of registeredNames) {
      try {
        modelContext.unregisterTool(name)
      } catch {
        // Ignore cleanup errors during unmount.
      }
    }
  }
}
