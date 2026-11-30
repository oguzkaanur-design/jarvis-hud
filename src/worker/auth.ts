export type Env = {
  ASSETS: Fetcher
  APP_ORIGIN?: string
  /** Project URL, e.g. https://abcdefgh.supabase.co */
  SUPABASE_URL?: string
  /** Public browser key; row level security protects the data. */
  SUPABASE_PUBLISHABLE_KEY?: string
  /** Server-only key used to mint short lived links for attachments. */
  SUPABASE_SECRET_KEY?: string
  /**
   * Google AI Studio key for the note editor. It stays on the Worker: the
   * browser never sees it and only talks to same-origin `/api/ai/edit`.
   */
  GEMINI_API_KEY?: string
  /** Optional model override, e.g. gemini-3.8-flash. */
  GEMINI_MODEL?: string
  /**
   * Optional second provider. When Gemini's models are overloaded the editor
   * falls through to Groq's free tier; without this key nothing changes.
   */
  GROQ_API_KEY?: string
  /** Optional Groq model override, e.g. openai/gpt-oss-120b. */
  GROQ_MODEL?: string
  /** Smart home: a Home Assistant base URL reachable from the internet. */
  HA_URL?: string
  /** Home Assistant long-lived access token. */
  HA_TOKEN?: string
  /** Experimental direct Tapo cloud control (unofficial API). */
  TAPO_EMAIL?: string
  TAPO_PASSWORD?: string
  /** Optional Tapo cloud region endpoint; defaults to the global one. */
  TAPO_API_URL?: string
  /**
   * The pre-Supabase D1 database, still bound to the environment. Only the
   * one-time legacy export reads it; the live app stores everything in
   * Supabase.
   */
  DB?: D1Database
}
