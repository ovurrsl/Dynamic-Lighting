/**
 * Single-writer capture ownership guard between the in-page capture path and
 * the browser extension engine.
 *
 * Keeps at most one capture writer active so both paths cannot simultaneously
 * contend for the screen capture stream or the serial port.
 */

export type CaptureOwner = 'none' | 'page' | 'extension'

export interface CaptureOwnershipState {
  pageActive: boolean
  extensionActive: boolean
}

export type CaptureOwnershipDecision =
  | { ok: true }
  | { ok: false, reason: 'extension-active' | 'page-active', message: string }

export function activeCaptureOwner (state: CaptureOwnershipState): CaptureOwner {
  if (state.extensionActive) return 'extension'
  if (state.pageActive) return 'page'
  return 'none'
}

export function canStartCaptureOwner (
  state: CaptureOwnershipState,
  requested: 'page' | 'extension'
): CaptureOwnershipDecision {
  if (requested === 'page' && state.extensionActive) {
    return {
      ok: false,
      reason: 'extension-active',
      message: 'Eklenti yakalaması çalışırken tarayıcı yakalaması başlatılamaz. Önce eklentiyi durdurun.'
    }
  }
  if (requested === 'extension' && state.pageActive) {
    return {
      ok: false,
      reason: 'page-active',
      message: 'Tarayıcı yakalaması çalışırken eklenti yakalaması başlatılamaz. Önce tarayıcı yakalamasını durdurun.'
    }
  }
  return { ok: true }
}
