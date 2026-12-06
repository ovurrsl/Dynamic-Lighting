import { Surface, Typography } from '@heroui/react'

/**
 * Static hero sent before the client panel. The interactive hero replaces it
 * when the panel chunk streams in. No licence, no capture control here.
 */
export function HeroShell () {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
      <header>
        <Surface
          className="flex flex-col gap-3 rounded-3xl border border-border p-6 shadow-surface"
          variant="default"
        >
          <Typography color="muted" type="body-sm">Kontrol paneli</Typography>
          <Typography type="h1">AmbiFlux</Typography>
          <Typography color="muted" type="body-sm">
            Ekranı takip eden monitör arkası ambilight.
          </Typography>
          <Typography color="muted" type="body-sm">Panel yükleniyor.</Typography>
        </Surface>
      </header>
    </div>
  )
}
