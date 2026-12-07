'use client'

import {
  Alert,
  Button,
  InputGroup,
  Label,
  ListBox,
  Select,
  TextField
} from '@heroui/react'

import type { Preset } from '#lib/client-api'

interface PresetsManagerProps {
  presets: Preset[]
  presetsLoading: boolean
  presetsError: string | null
  selectedPresetId: string | null
  presetName: string
  presetBusy: 'save' | 'delete' | null
  onSelectPreset: (id: string | null) => void
  onPresetNameChange: (name: string) => void
  onApply: () => void
  onDelete: () => void
  onSave: () => void
}

/**
 * Authenticated cloud presets controls, loaded lazily so visitors without an
 * active licence do not pay for Select/ListBox/TextField bundle code upfront.
 */
export function PresetsManager ({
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
  onSave
}: PresetsManagerProps) {
  return (
    <>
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

      {presetsError !== null && (
        <Alert role="alert" status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{presetsError}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}
    </>
  )
}
