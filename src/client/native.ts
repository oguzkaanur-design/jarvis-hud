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
  /** True when the phone has a speech recognition service (APK 2.6.0+). */
  dictationAvailable?: () => boolean
  /** Starts the phone's own dictation: "ok", "permission" or "error:…". */
  startDictation?: () => string
  /** Stops listening and delivers the final text; keep what was heard. */
  stopDictation?: () => void
  /** Drops the dictation without inserting anything. */
  cancelDictation?: () => void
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
}

declare global {
  interface Window {
    /** Called by the Android shell before it lets the back button close the app. */
    murekkepBack?: () => boolean
    /** Only present inside the Android shell. */
    MurekkepNative?: NativeBridge
    /** Runs a command after Android's native confirmation sheet. */
    murekkepVoiceCommand?: (raw: string) => string
    /** Partial transcript while the phone dictates; finalized on the last call. */
    murekkepDictation?: (text: string, final: boolean) => void
    /** "ready" once the recognizer is listening. */
    murekkepDictationState?: (state: string) => void
    /** "error:no-match", "error:timeout" and friends. */
    murekkepDictationError?: (code: string) => void
  }
}

export function nativeBridge(): NativeBridge | undefined {
  if (typeof window === 'undefined') return undefined
  return window.MurekkepNative
}
