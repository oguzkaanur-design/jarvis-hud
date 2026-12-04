/**
 * The notes shell has two looks. `editoryal` is the 2.0 design, whose stylesheet
 * is injected only for this look (`editorialStyles.ts`); `klasik` receives no
 * editorial CSS at all and falls back to the untouched 1.x `style.css`. Only the
 * notes shell has a look: the HUD, finance and the modal system stay as they are.
 */
export type LookId = 'editoryal' | 'klasik'

export const DEFAULT_LOOK: LookId = 'editoryal'

export function normalizeLook(value: unknown): LookId {
  return value === 'klasik' ? 'klasik' : DEFAULT_LOOK
}
