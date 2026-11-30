/**
 * The Android shell injects this object into the WebView. Browser tabs, the
 * PWA and the Windows shell do not have it, so every call must stay optional.
 */
export type NativeBridge = {
  setBackAvailable?: (open: boolean) => void
  /** Replaces every scheduled note reminder; returns how many were armed. */
  syncReminders?: (json: string) => number
  cancelReminder?: (noteId: string) => void
  /** JSON list of snoozes applied from notifications; cleared after reading. */
  takeReminderSnoozes?: () => string
  /** Shows the Android 13+ notification permission dialog when needed. */
  requestNotifications?: () => void
  notificationsAllowed?: () => boolean
  /** Opens this app's system settings, where a denied mic can be re-enabled. */
  openAppSettings?: () => void
  /** True when Android already granted the microphone. */
  microphoneAllowed?: () => boolean
  /** Shows Android's microphone permission dialog. */
  requestMicrophone?: () => void
  /** Records with the phone's recorder: "ok", "permission" or "error:…". */
  startVoiceRecording?: () => string
  /** Stops the clip and returns its base64 data, or an "error:…" code. */
  stopVoiceRecording?: () => string
  cancelVoiceRecording?: () => void
  /** JSON with battery, RAM, disk and core count; Android shell only. */
  systemStats?: () => string
  /** Opens the Korb shopping app; only the combined Android app has it. */
  openShopping?: () => void
  /** Adds one product to Korb's Room list; returns "ok:<id>" or "error:…". */
  addShoppingItem?: (name: string) => string
  /**
   * Native Korb read model: list, pantry, Pfand, cash and history as JSON.
   * The combined Android app exposes it; a plain browser does not.
   */
  korbSnapshot?: () => string
  setKorbItemDone?: (id: string, done: boolean) => string
  setKorbItemQty?: (id: string, qty: number) => string
  removeKorbItem?: (id: string) => string
  clearKorbDone?: () => string
  addKorbPantryItem?: (
    name: string,
    qty: number,
    min: number,
    expiry: number,
    unit: string,
  ) => string
  setKorbPantryQty?: (id: string, qty: number) => string
  deleteKorbPantryItem?: (id: string) => string
  addKorbPantryToList?: (id: string) => string
  addKorbPfandEntry?: (label: string, unitAmount: number, qty: number) => string
  setKorbPfandQty?: (id: string, qty: number) => string
  deleteKorbPfandEntry?: (id: string) => string
  cashInKorbPfand?: (id: string) => string
  cashInAllKorbPfand?: () => string
  clearReturnedKorbPfand?: () => string
  addKorbMoneyEntry?: (account: string, amount: number, note: string) => string
  deleteKorbMoneyEntry?: (id: string) => string
  /** Opens the existing native receipt OCR screen; it writes to Korb's Room data. */
  openKorbReceipt?: () => void
  /** Opens the existing native barcode scanner; confirming adds the product. */
  openKorbBarcode?: () => void
}

declare global {
  interface Window {
    /** Called by the Android shell before it lets the back button close the app. */
    murekkepBack?: () => boolean
    /** Only present inside the Android shell. */
    MurekkepNative?: NativeBridge
    /** Runs a command after Android's native confirmation sheet. */
    murekkepVoiceCommand?: (raw: string) => string
  }
}

export function nativeBridge(): NativeBridge | undefined {
  if (typeof window === 'undefined') return undefined
  return window.MurekkepNative
}
