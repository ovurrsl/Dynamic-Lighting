import type { NextConfig } from 'next'

/**
 * Standard Next.js config. `output: 'standalone'` is the Node server image
 * used by Docker (`node server.js`). `npm start` still runs `next start`
 * against `.next/` for a normal Node host. No provider-specific output,
 * headers, or runtime.
 */
const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }
]

const isStaticExport = process.env.NEXT_OUTPUT_EXPORT === '1'

const nextConfig: NextConfig = {
  output: isStaticExport ? 'export' : 'standalone',
  ...(isStaticExport ? { images: { unoptimized: true } } : {}),
  poweredByHeader: false,
  experimental: {
    turbopackPluginRuntimeStrategy: 'workerThreads',
    optimizePackageImports: ['@heroui/react']
  },

  // Fail the build on a type error rather than shipping it. This is the default,
  // stated explicitly because turning it off is a common shortcut.
  typescript: { ignoreBuildErrors: false },

  // Health probes must not be cached: a cached /healthz would report a dead
  // process as alive.
  async headers () {
    return [
      {
        source: '/:path*',
        headers: SECURITY_HEADERS
      },
      {
        source: '/healthz',
        headers: [{ key: 'cache-control', value: 'no-store, max-age=0' }]
      },
      {
        source: '/readyz',
        headers: [{ key: 'cache-control', value: 'no-store, max-age=0' }]
      }
    ]
  }
}

export default nextConfig
