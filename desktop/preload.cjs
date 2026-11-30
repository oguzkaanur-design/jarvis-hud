const { contextBridge, ipcRenderer } = require('electron')

// The smallest possible surface: native print and native "save as PDF".
contextBridge.exposeInMainWorld('murekkepDesktop', {
  isDesktop: true,
  print: () => ipcRenderer.invoke('murekkep:print'),
  savePdf: (name) => ipcRenderer.invoke('murekkep:save-pdf', name),
  openNote: (id) => ipcRenderer.send('murekkep:open-note', id),
  openCapture: () => ipcRenderer.send('murekkep:open-capture'),
  // "desktop" = on the wallpaper under other windows; "top" = always on top.
  getWidgetMode: () => ipcRenderer.invoke('murekkep:widget-mode-get'),
  setWidgetMode: (mode) => ipcRenderer.send('murekkep:widget-mode', mode),
  onWidgetMode: (listener) => {
    const handler = (_event, mode) => listener(mode)
    ipcRenderer.on('murekkep:widget-mode', handler)
    return () => ipcRenderer.removeListener('murekkep:widget-mode', handler)
  },
  // Older page bundles still send the plain always-on-top switch.
  setWidgetOnTop: (onTop) => ipcRenderer.send('murekkep:widget-top', onTop),
  // Recovery when the page itself is stuck: clean cache, then reload.
  clearCache: () => ipcRenderer.send('murekkep:clear-cache'),
  // The HUD's system widget reads CPU/RAM/disk from the main process.
  systemStats: () => ipcRenderer.invoke('murekkep:system-stats'),
})

// Menu commands arrive as ordinary window events so the web app can react.
ipcRenderer.on('murekkep:print-request', () => {
  window.dispatchEvent(new Event('murekkep:print'))
})
ipcRenderer.on('murekkep:pdf-request', () => {
  window.dispatchEvent(new Event('murekkep:pdf'))
})
