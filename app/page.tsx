'use client'

import { Toast } from '@heroui/react'

import { ControlPanel } from '#components/ControlPanel'

/**
 * The panel shell. A client component on purpose: it reads localStorage and
 * holds session state, neither of which exists during a server render.
 */
export default function Page () {
  return (
    <>
      {/* Mounted once. HeroUI v3 has no provider, but toasts need this. */}
      <Toast.Provider />
      <ControlPanel />
    </>
  )
}
