/**
 * The Windows desktop shell exposes a tiny bridge through its preload script.
 * In the browser this is simply undefined, so the web app keeps working.
 */
export type WidgetMode = 'desktop' | 'top'

export type DesktopSystemStats = {
  cpuCores?: number
  cpuLoad?: number
  ramTotal?: number
  ramFree?: number
  diskTotal?: number
  diskFree?: number
}

export type DesktopBridge = {
  isDesktop: true
  print: () => void
  savePdf: (name: string) => Promise<{ ok: boolean; canceled?: boolean }>
  /** Shows the main window with this note open. */
  openNote?: (id: string) => void
  /** Shows the main window's quick capture panel. */
  openCapture?: () => void
  /** Which layer the desktop notes board uses. */
  getWidgetMode?: () => Promise<WidgetMode>
  setWidgetMode?: (mode: WidgetMode) => void
  /** Fires when the tray or the board switches the layer. */
  onWidgetMode?: (listener: (mode: WidgetMode) => void) => () => void
  /** Clears the shell's page cache, then reloads every window. */
  clearCache?: () => void
  /** Kept for shells from before 1.2. */
  setWidgetOnTop?: (onTop: boolean) => void
  /** CPU/RAM/disk of the Windows machine; absent in older shells. */
  systemStats?: () => Promise<DesktopSystemStats>
}

export const desktop = (
  globalThis as typeof globalThis & { murekkepDesktop?: DesktopBridge }
).murekkepDesktop
