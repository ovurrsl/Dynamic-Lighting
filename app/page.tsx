import dynamic from 'next/dynamic'

import { HeroShell } from '#components/HeroShell'

const ControlPanel = dynamic(
  () => import('#components/ControlPanel').then((mod) => mod.ControlPanel),
  { loading: () => <HeroShell /> }
)

/**
 * The hero shell is the first paint. The panel chunk, then the layout and
 * device cards, stream in behind Suspense. Capture and serial state stay in
 * the client panel.
 */
export default function Page () {
  return <ControlPanel />
}
