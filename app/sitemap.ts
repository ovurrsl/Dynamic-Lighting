import type { MetadataRoute } from 'next'

import { PUBLIC_PAGES, SITE_URL } from '#data/site'

const LAST_MODIFIED = new Date('2026-12-07T00:00:00.000Z')

export default function sitemap (): MetadataRoute.Sitemap {
  return PUBLIC_PAGES.map((page) => ({
    url: page.path === '/' ? `${SITE_URL}/` : `${SITE_URL}${page.path}`,
    lastModified: LAST_MODIFIED,
    changeFrequency: page.changeFrequency,
    priority: page.priority
  }))
}
