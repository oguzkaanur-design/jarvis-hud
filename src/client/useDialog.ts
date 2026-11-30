/**
 * Runs a native `<dialog>` in modal mode.
 *
 * The browser then owns the hard parts of a modal: focus cannot leave the
 * dialog, the page behind it is inert, and Escape fires `cancel`. This hook
 * adds the two pieces the platform does not give for free when React unmounts
 * the dialog itself:
 *
 *   · focus lands on the first control marked `data-autofocus` (or the first
 *     focusable child) instead of the backdrop button;
 *   · the element that opened the dialog gets focus back when it closes.
 */
import { useEffect, useRef } from 'react'
import type { SyntheticEvent } from 'react'

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function useModalDialog(onClose: () => void) {
  const ref = useRef<HTMLDialogElement | null>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const opener =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null

    if (!dialog.open) dialog.showModal()

    const preferred = dialog.querySelector<HTMLElement>('[data-autofocus]')
    const target =
      preferred && !preferred.matches(':disabled')
        ? preferred
        : dialog.querySelector<HTMLElement>(FOCUSABLE)
    target?.focus()

    return () => {
      if (dialog.open) dialog.close()
      opener?.focus()
    }
  }, [])

  const cancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    // Let React own the close, so the dialog unmounts with its own exit path.
    event.preventDefault()
    onClose()
  }

  return { dialogRef: ref, dialogProps: { onCancel: cancel } }
}
