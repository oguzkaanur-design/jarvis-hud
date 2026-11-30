import { getSupabase } from './supabase'

/**
 * Live updates for one account. Row level security runs on the realtime
 * stream too, so a subscriber only receives its own rows. The callback never
 * carries data: the sync round fetches the current state, which keeps a burst
 * of edits from racing a half-applied payload.
 */
/** Two hooks subscribe to the same tables; each needs its own channel. */
let subscriptions = 0

export function subscribeToChanges(
  userId: string,
  onChange: () => void,
): () => void {
  let live = true
  let stop = () => {}
  let timer = 0

  const fire = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => onChange(), 300)
  }

  void getSupabase().then((client) => {
    if (!live) return
    const filter = `owner_sub=eq.${userId}`
    subscriptions += 1
    const channel = client
      .channel(`murekkep-${userId}-${subscriptions}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notes', filter },
        fire,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notebooks', filter },
        fire,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'blocks', filter },
        fire,
      )
      .subscribe()
    stop = () => {
      window.clearTimeout(timer)
      void client.removeChannel(channel)
    }
  })

  return () => {
    live = false
    stop()
  }
}
