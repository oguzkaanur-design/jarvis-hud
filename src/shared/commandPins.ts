/** Keeps pinned command ids well-formed and in the order the user chose. */
export function normalizePinnedCommands(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const next: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const id = item.trim()
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || seen.has(id)) continue
    seen.add(id)
    next.push(id)
    if (next.length >= 32) break
  }
  return next
}
