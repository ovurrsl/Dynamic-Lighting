import { APP_VERSION } from '#data/version'

/**
 * The update manifest, checked in rather than stored in the database.
 *
 * Releases are a git operation anyway (tag, build, publish artefacts), so keeping
 * the manifest next to them means a release is one commit and one deploy, with no
 * chance of the database and the published binaries disagreeing.
 *
 * Edited as part of a release commit.
 */

export interface ArtefactInfo {
  version: string
  url: string | null
  sha256: string | null
  notes: string
  board?: string
}

export interface ChannelInfo {
  engine: ArtefactInfo
  firmware: ArtefactInfo
}

export const CHANNELS = ['stable', 'beta'] as const
export type ChannelName = (typeof CHANNELS)[number]

export const manifest: Partial<Record<ChannelName, ChannelInfo>> = {
  stable: {
    engine: {
      version: APP_VERSION,
      url: null,
      sha256: null,
      notes: 'Henüz hazır motor paketi yayınlanmadı; tarayıcı motoru doğrudan çalışır.'
    },
    firmware: {
      version: APP_VERSION,
      board: 'arduino_nano_esp32',
      url: null,
      sha256: null,
      notes: 'Henüz hazır firmware ikili dosyası yayınlanmadı; yerel .bin dosyası yükleyebilirsiniz.'
    }
  }
}
