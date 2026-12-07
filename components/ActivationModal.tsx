'use client'

import { Modal } from '@heroui/react'

import { Activation } from '#components/Activation'
import type { LicenceGrant } from '#lib/client-api'

interface ActivationModalProps {
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
  onActivated: (grant: LicenceGrant) => void
  onCancel: () => void
}

/**
 * Wraps the licence activation modal so it can be dynamically loaded only when
 * a visitor opens the activation flow.
 */
export function ActivationModal ({
  isOpen,
  onOpenChange,
  onActivated,
  onCancel
}: ActivationModalProps) {
  return (
    <Modal isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal.Backdrop>
        <Modal.Container placement="auto">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Activation onActivated={onActivated} onCancel={onCancel} />
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}
