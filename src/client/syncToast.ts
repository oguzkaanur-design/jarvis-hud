import { toast } from 'sonner'

/** What one sync round reports back to its caller. */
export type SyncOutcome = { ok: boolean; error?: string }

const clean = (message: string) => message.trim().replace(/\.$/, '')

/**
 * The “Şimdi eşitle” button. Sonner swaps the loading toast in place, so a
 * fast round shows one message that changes instead of flashing two.
 *
 * `runSync` resolves with `{ ok: false }` for an offline device, a busy round
 * and a failed request alike; the message it carries is the one worth showing.
 */
export function syncWithToast(run: () => Promise<SyncOutcome>) {
  return toast.promise(
    run().then((outcome) => {
      if (!outcome.ok) throw new Error(outcome.error || 'Eşitlenemedi')
      return outcome
    }),
    {
      loading: 'Eşitleniyor…',
      success: 'Eşitlendi — tüm cihazlarda güncel',
      error: (cause) =>
        `Eşitlenemedi — ${clean(
          cause instanceof Error ? cause.message : 'yeniden denenecek',
        )}`,
    },
  )
}
