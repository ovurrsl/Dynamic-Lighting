'use client'

import {
  Alert,
  Button,
  Card,
  InputGroup,
  Label,
  ListBox,
  Select,
  TextField
} from '@heroui/react'

import type { LocalPreset } from '#lib/local-presets'

interface LocalPresetsCardProps {
  presets: LocalPreset[]
  presetsLoading: boolean
  presetsError: string | null
  selectedPresetId: string | null
  presetName: string
  presetBusy: 'save' | 'delete' | 'export' | 'import' | null
  onSelectPreset: (id: string | null) => void
  onPresetNameChange: (name: string) => void
  onApply: () => void
  onDelete: () => void
  onSave: () => void
  onExport: () => void
  onImport: () => void
}

/**
 * Local browser presets card, dynamically imported below the fold so initial
 * hydration does not parse Select/ListBox/TextField bundles immediately.
 */
export function LocalPresetsCard ({
  presets,
  presetsLoading,
  presetsError,
  selectedPresetId,
  presetName,
  presetBusy,
  onSelectPreset,
  onPresetNameChange,
  onApply,
  onDelete,
  onSave,
  onExport,
  onImport
}: LocalPresetsCardProps) {
  return (
    <Card variant="default">
      <Card.Header>
        <Card.Title render={(props) => <h2 {...props} />}>Profiller</Card.Title>
        <Card.Description>
          Monitör yerleşimini ve kalibrasyon ayarlarını bu tarayıcıya kaydedin veya geri yükleyin.
        </Card.Description>
      </Card.Header>
      <Card.Content className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <Select
            className="min-w-52 flex-1"
            isDisabled={presetsLoading || presets.length === 0}
            placeholder={presetsLoading ? 'Yükleniyor…' : 'Kayıtlı profil yok'}
            value={selectedPresetId}
            variant="secondary"
            onChange={(value) => onSelectPreset(value === null ? null : String(value))}
          >
            <Label>Kayıtlı profiller</Label>
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {presets.map((preset) => (
                  <ListBox.Item id={preset.id} key={preset.id} textValue={preset.name}>
                    {preset.name}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
          <Button
            isDisabled={selectedPresetId === null || presetBusy !== null}
            size="sm"
            variant="secondary"
            onPress={onApply}
          >
            Yükle
          </Button>
          <Button
            isDisabled={selectedPresetId === null || presetBusy !== null}
            isPending={presetBusy === 'delete'}
            size="sm"
            variant="danger-soft"
            onPress={onDelete}
          >
            Sil
          </Button>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <TextField
            className="min-w-52 flex-1"
            isDisabled={presetBusy !== null}
            name="presetName"
            value={presetName}
            onChange={onPresetNameChange}
          >
            <Label>Geçerli yapılandırmayı kaydet</Label>
            <InputGroup variant="secondary">
              <InputGroup.Input placeholder="Örn. Oyun 27 inç" />
            </InputGroup>
          </TextField>
          <Button
            isDisabled={presetBusy !== null}
            isPending={presetBusy === 'save'}
            size="sm"
            variant="primary"
            onPress={onSave}
          >
            Kaydet
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
          <Button
            isDisabled={presetsLoading || presets.length === 0 || presetBusy !== null}
            isPending={presetBusy === 'export'}
            size="sm"
            variant="secondary"
            onPress={onExport}
          >
            Dışa aktar (JSON)
          </Button>
          <Button
            isDisabled={presetBusy !== null}
            isPending={presetBusy === 'import'}
            size="sm"
            variant="secondary"
            onPress={onImport}
          >
            İçe aktar (JSON)
          </Button>
        </div>

        {presetsError !== null && (
          <Alert role="alert" status="danger">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Description>{presetsError}</Alert.Description>
            </Alert.Content>
          </Alert>
        )}
      </Card.Content>
    </Card>
  )
}
