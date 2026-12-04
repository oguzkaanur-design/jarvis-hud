const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  session,
  shell,
} = require('electron')
const { spawn } = require('node:child_process')
const { writeFile } = require('node:fs/promises')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createUrlGuard } = require('./url-guard.cjs')
const { createExternalOpener, installNavigationGuard } = require('./navigation.cjs')

// Point the shell at any deployment with MUREKKEP_URL=... before launching.
const APP_URL =
  process.env.MUREKKEP_URL || 'https://murekkep-2lpe3f-preview.freebuff.page'

/**
 * A typo in MUREKKEP_URL stops the shell with a plain explanation instead of
 * loading an address that is not a web page.
 */
function configuredUrlGuard() {
  try {
    // Only the parsed app origin may stay inside a shell window: a prefix test
    // on an APP_URL without a trailing slash also accepts
    // https://…freebuff.page.attacker.example and would hand that page the
    // preload API. A packaged build never allows a plain-http loopback origin.
    return createUrlGuard(APP_URL, { allowLocalDev: !app.isPackaged })
  } catch (error) {
    dialog.showErrorBox(
      'Mürekkep — sunucu adresi geçersiz',
      `${error.message}\n\nMUREKKEP_URL ayarını düzeltip Mürekkep'i yeniden aç.`,
    )
    app.exit(1)
    // `app.exit` ends the process; the throw keeps the failure fatal if it
    // ever returns instead of running with an address the policy refused.
    throw error
  }
}

const urlGuard = configuredUrlGuard()
/** https and mailto links leave the shell; nothing else is launched. */
const openExternal = createExternalOpener(urlGuard, shell)

// `Mürekkep.exe --widget` opens only the desktop notes board; a desktop or
// taskbar shortcut can pass the flag for a one-click widget.
const WIDGET_ONLY = process.argv.includes('--widget')

let win = null
let captureWin = null
let stickyWin = null
let widgetWin = null
// “desktop” keeps the board under every other window, on the wallpaper;
// “top” is the old always-on-top behaviour. The tray switches between them.
let widgetMode = 'desktop'
let pinProc = null
let widgetRestoring = false
let tray = null

const SHELL_STATE = 'shell-version'

/** A broken page cache must never greet the user with an empty window. */
async function clearWebCaches() {
  try {
    await session.defaultSession.clearStorageData({
      origin: urlGuard.origin,
      storages: ['serviceworkers', 'cachestorage'],
    })
  } catch {
    // Nothing cached, or the profile is busy: there is nothing to clear.
  }
}

/** One cleanup per shell version clears a service worker left by an older page. */
async function resetStaleWebCache() {
  let seen = ''
  try {
    seen = JSON.parse(fs.readFileSync(stateFile(SHELL_STATE), 'utf8'))?.version ?? ''
  } catch {
    // First launch under this marker.
  }
  if (seen === app.getVersion()) return
  await clearWebCaches()
  try {
    fs.writeFileSync(stateFile(SHELL_STATE), JSON.stringify({ version: app.getVersion() }))
  } catch {
    // The marker only saves a little work next time.
  }
}

async function clearCachesAndReload() {
  await clearWebCaches()
  for (const target of [win, widgetWin, captureWin, stickyWin]) {
    if (!target || target.isDestroyed()) continue
    void target.webContents.reloadIgnoringCache()
  }
}

const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"]/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character],
  )

/** Shown instead of a blank window when the site cannot be reached at all. */
function failurePage(code, description) {
  const html = `<!doctype html>
<html lang="tr"><head><meta charset="utf-8">
<title>Mürekkep — bağlantı kurulamadı</title>
<style>
  html,body{height:100%;margin:0}
  body{display:grid;place-items:center;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;
    background:radial-gradient(120% 90% at 50% 0%,#fbf8f2 0%,#f2eee6 65%);color:#2c2a26}
  main{max-width:42rem;padding:2.5rem;text-align:center}
  .mark{display:grid;place-items:center;width:52px;height:52px;margin:0 auto 1rem;border-radius:15px;
    background:#2c2a26;color:#fbf8f2;font-size:28px;font-weight:600}
  h1{margin:0 0 .5rem;font-size:1.35rem}
  p{margin:0 0 .75rem;color:#6b665d;line-height:1.5}
  code{font-size:.8rem;color:#8a8378}
  a{display:inline-block;margin-top:.75rem;padding:.7rem 1.2rem;border-radius:999px;
    background:#2c2a26;color:#fbf8f2;text-decoration:none;font-weight:600}
</style></head>
<body><main>
  <span class="mark">M</span>
  <h1>Defter açılamadı</h1>
  <p>Mürekkep sunucusuna ulaşılamadı. İnternet bağlantını kontrol edip yeniden dene.</p>
  <p><code>${escapeHtml(code)} · ${escapeHtml(description)}</code></p>
  <a href="${escapeHtml(APP_URL)}">Yeniden dene</a>
</main></body></html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

/**
 * A blank window is worse than a reload: a renderer crash is retried a few
 * times, and a failed load explains itself with a retry link.
 */
function guardWindow(target, label) {
  installNavigationGuard(target.webContents, urlGuard, openExternal)
  let recoveries = 0
  target.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || recoveries >= 3) return
    recoveries += 1
    console.error(
      `Mürekkep: ${label} çizim süreci kapandı (${details.reason}); yeniden açılıyor.`,
    )
    setTimeout(() => {
      if (!target.isDestroyed()) target.webContents.reload()
    }, 400)
  })
  target.webContents.on(
    'did-fail-load',
    (_event, code, description, url, isMainFrame) => {
      // -3 is an aborted navigation, not a failure worth an error screen.
      if (!isMainFrame || code === -3 || url.startsWith('data:')) return
      console.error(`Mürekkep: ${label} yüklenemedi (${code} ${description}).`)
      void target.loadURL(failurePage(code, description))
    },
  )
}

/** A BrowserWindow that already carries the navigation guard and recovery. */
function shellWindow(options, label) {
  const target = new BrowserWindow(options)
  guardWindow(target, label)
  return target
}

function createWindow() {
  win = shellWindow({
    width: 1360,
    height: 900,
    minWidth: 780,
    minHeight: 560,
    backgroundColor: '#f2eee6',
    title: 'Mürekkep',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  }, 'ana pencere')

  win.once('ready-to-show', () => win.show())
  void win.loadURL(APP_URL)

  win.on('closed', () => {
    win = null
  })
}

function captureUrl() {
  return `${APP_URL}${APP_URL.includes('?') ? '&' : '?'}capture=1`
}

/**
 * The small always-on-top window behind Ctrl+Shift+N. It loads the same app
 * with ?capture=1, so the web panel does the saving and this file only keeps
 * the window around.
 */
function openCapture() {
  if (captureWin && !captureWin.isDestroyed()) {
    captureWin.show()
    captureWin.focus()
    return
  }
  captureWin = shellWindow({
    width: 600,
    height: 470,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    title: 'Mürekkep — Hızlı yakalama',
    backgroundColor: '#f2eee6',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  }, 'hızlı yakalama')
  captureWin.setMenuBarVisibility(false)
  captureWin.once('ready-to-show', () => {
    captureWin.show()
    captureWin.focus()
  })
  captureWin.on('closed', () => {
    captureWin = null
  })
  void captureWin.loadURL(captureUrl())
}

/**
 * The desktop sticky note: a frameless always-on-top window on ?sticky=1.
 * Position and size are remembered, the unsaved text lives in the page's
 * localStorage, so closing it does not throw a half-written thought away.
 */
function stickyUrl() {
  return `${APP_URL}${APP_URL.includes('?') ? '&' : '?'}sticky=1`
}

function stateFile(name) {
  return path.join(app.getPath('userData'), `${name}.json`)
}

function savedBounds(name, fallback) {
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile(name), 'utf8'))
    if (
      Number.isFinite(saved.x) &&
      Number.isFinite(saved.y) &&
      Number.isFinite(saved.width) &&
      Number.isFinite(saved.height)
    ) {
      return saved
    }
  } catch {
    // First run, or a corrupt file: fall back to the default corner.
  }
  return fallback
}

function rememberBounds(target, name) {
  const save = () => {
    if (!target || target.isDestroyed() || target.isMinimized()) return
    try {
      fs.writeFileSync(stateFile(name), JSON.stringify(target.getBounds()))
    } catch {
      // Remembering the position is a convenience, never a failure.
    }
  }
  target.on('resized', save)
  target.on('moved', save)
}

function openSticky() {
  if (stickyWin && !stickyWin.isDestroyed()) {
    stickyWin.show()
    stickyWin.focus()
    return
  }
  stickyWin = shellWindow({
    ...savedBounds('sticky', { width: 340, height: 420 }),
    minWidth: 260,
    minHeight: 220,
    frame: false,
    resizable: true,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    title: 'Mürekkep — Yapışkan not',
    backgroundColor: '#f2eee6',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  }, 'yapışkan not')
  stickyWin.setMenuBarVisibility(false)
  stickyWin.once('ready-to-show', () => {
    stickyWin.show()
    stickyWin.focus()
  })
  stickyWin.on('closed', () => {
    stickyWin = null
  })
  rememberBounds(stickyWin, 'sticky')
  void stickyWin.loadURL(stickyUrl())
}

/**
 * The desktop notes board: a frameless transparent window on ?widget=1.
 *
 * In “desktop” mode a small PowerShell helper keeps the window at the bottom
 * of the z-order (HWND_BOTTOM), so the cards live on the wallpaper and every
 * other window covers them. “top” keeps the board above everything instead.
 */
const PIN_HELPER = path.join(__dirname, 'pin-bottom.ps1')

function widgetUrl() {
  return `${APP_URL}${APP_URL.includes('?') ? '&' : '?'}widget=1`
}

function readWidgetMode() {
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile('widget-mode'), 'utf8'))
    return saved?.mode === 'top' ? 'top' : 'desktop'
  } catch {
    return 'desktop'
  }
}

/** The helper is copied out of app.asar, which PowerShell cannot read. */
function pinHelperPath() {
  const copy = path.join(app.getPath('userData'), 'pin-bottom.ps1')
  try {
    const source = fs.readFileSync(PIN_HELPER, 'utf8')
    let current = ''
    try {
      current = fs.readFileSync(copy, 'utf8')
    } catch {
      // First run: the copy does not exist yet.
    }
    if (current !== source) fs.writeFileSync(copy, source)
    return copy
  } catch {
    return PIN_HELPER
  }
}

function powershellPath() {
  const candidate = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  return fs.existsSync(candidate) ? candidate : 'powershell.exe'
}

function widgetHandle() {
  if (!widgetWin || widgetWin.isDestroyed()) return null
  const handle = widgetWin.getNativeWindowHandle()
  if (!handle) return null
  const value =
    handle.length >= 8 ? handle.readBigInt64LE(0) : BigInt(handle.readInt32LE(0))
  return value > 0n ? value.toString() : null
}

function stopPinLoop() {
  const running = pinProc
  pinProc = null
  if (!running) return
  try {
    running.kill()
  } catch {
    // Already gone.
  }
}

/** Keeps the board below every other window while it does not have focus. */
function startPinLoop() {
  stopPinLoop()
  if (process.platform !== 'win32') return
  const hwnd = widgetHandle()
  if (!hwnd) return
  try {
    const helper = spawn(
      powershellPath(),
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        pinHelperPath(),
        '-Hwnd',
        hwnd,
      ],
      { windowsHide: true, stdio: 'ignore' },
    )
    pinProc = helper
    const forget = () => {
      if (pinProc === helper) pinProc = null
    }
    helper.on('exit', forget)
    helper.on('error', forget)
  } catch {
    pinProc = null
  }
}

function applyWidgetMode() {
  const board = widgetWin
  if (!board || board.isDestroyed()) return
  if (widgetMode === 'top' || process.platform !== 'win32') {
    stopPinLoop()
    board.setAlwaysOnTop(true, 'floating')
    return
  }
  board.setAlwaysOnTop(false)
  startPinLoop()
}

function setWidgetMode(mode) {
  widgetMode = mode === 'top' ? 'top' : 'desktop'
  try {
    fs.writeFileSync(stateFile('widget-mode'), JSON.stringify({ mode: widgetMode }))
  } catch {
    // The choice still applies for this run.
  }
  applyWidgetMode()
  refreshTrayMenu()
  if (widgetWin && !widgetWin.isDestroyed()) {
    widgetWin.webContents.send('murekkep:widget-mode', widgetMode)
  }
}

function openWidget() {
  if (widgetWin && !widgetWin.isDestroyed()) {
    widgetWin.show()
    widgetWin.focus()
    return
  }
  widgetWin = shellWindow({
    ...savedBounds('widget', { width: 330, height: 500 }),
    minWidth: 260,
    minHeight: 240,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: true,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: widgetMode === 'top',
    skipTaskbar: true,
    title: 'Mürekkep — Masaüstü notları',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  }, 'masaüstü notları')
  widgetWin.setMenuBarVisibility(false)
  // Showing without focus lets the board appear without stealing the cursor.
  widgetWin.once('ready-to-show', () => {
    widgetWin.showInactive()
    applyWidgetMode()
  })
  // Win+D and “show desktop” minimise ordinary windows. A board that lives on
  // the wallpaper belongs to the desktop, so it returns without taking focus.
  widgetWin.on('minimize', () => {
    if (widgetMode !== 'desktop' || widgetRestoring) return
    widgetRestoring = true
    setTimeout(() => {
      widgetRestoring = false
      if (!widgetWin || widgetWin.isDestroyed() || !widgetWin.isMinimized()) {
        return
      }
      widgetWin.restore()
      widgetWin.showInactive()
      applyWidgetMode()
    }, 150)
  })
  widgetWin.on('closed', () => {
    stopPinLoop()
    widgetWin = null
  })
  rememberBounds(widgetWin, 'widget')
  void widgetWin.loadURL(widgetUrl())
}

function showMain() {
  if (!win || win.isDestroyed()) createWindow()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  return win
}

function widgetModeItems() {
  return [
    {
      label: 'Masaüstü katmanı (diğer pencerelerin altında)',
      type: 'radio',
      checked: widgetMode === 'desktop',
      click: () => setWidgetMode('desktop'),
    },
    {
      label: 'Her zaman üstte',
      type: 'radio',
      checked: widgetMode === 'top',
      click: () => setWidgetMode('top'),
    },
  ]
}

function trayTemplate() {
  return [
    {
      label: 'Hızlı yakala',
      accelerator: 'CommandOrControl+Shift+N',
      click: () => openCapture(),
    },
    {
      label: 'Yapışkan not',
      accelerator: 'CommandOrControl+Alt+S',
      click: () => openSticky(),
    },
    { label: 'Masaüstü notları', click: () => openWidget() },
    { label: 'Masaüstü notu modu', submenu: widgetModeItems() },
    {
      label: "Mürekkep'i aç",
      click: () => {
        if (win) {
          win.show()
          win.focus()
        } else {
          createWindow()
        }
      },
    },
    { type: 'separator' },
    { label: 'Çıkış', click: () => app.quit() },
  ]
}

function refreshTrayMenu() {
  if (!tray) return
  tray.setContextMenu(Menu.buildFromTemplate(trayTemplate()))
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png'))
  tray = new Tray(
    icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: 16, height: 16 }),
  )
  tray.setToolTip('Mürekkep — hızlı not için Ctrl+Shift+N')
  refreshTrayMenu()
  tray.on('click', () => {
    if (win) {
      win.show()
      win.focus()
    } else {
      createWindow()
    }
  })
}

function registerCaptureShortcut() {
  const ok = globalShortcut.register('CommandOrControl+Shift+N', () =>
    openCapture(),
  )
  if (!ok) console.warn('Mürekkep: Ctrl+Shift+N başka bir uygulamada kullanılıyor.')
  // Ctrl+Alt+S instead of Ctrl+Shift+S, which browsers and editors already
  // use for “Save As”.
  const sticky = globalShortcut.register('CommandOrControl+Alt+S', () =>
    openSticky(),
  )
  if (!sticky)
    console.warn('Mürekkep: Ctrl+Alt+S başka bir uygulamada kullanılıyor.')
}

function buildMenu() {
  const template = [
    {
      label: 'Dosya',
      submenu: [
        {
          label: 'Hızlı yakala',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => openCapture(),
        },
        {
          label: 'Yapışkan not',
          accelerator: 'CmdOrCtrl+Alt+S',
          click: () => openSticky(),
        },
        { label: 'Masaüstü notları', click: () => openWidget() },
        {
          label: 'Yazdır…',
          accelerator: 'CmdOrCtrl+P',
          click: () => win?.webContents.send('murekkep:print-request'),
        },
        {
          label: 'PDF olarak kaydet…',
          accelerator: 'CmdOrCtrl+Shift+P',
          click: () => win?.webContents.send('murekkep:pdf-request'),
        },
        { type: 'separator' },
        { label: 'Yeniden yükle', accelerator: 'CmdOrCtrl+R', click: () => win?.reload() },
        { type: 'separator' },
        { role: 'quit', label: 'Çıkış' },
      ],
    },
    { role: 'editMenu', label: 'Düzen' },
    {
      label: 'Görünüm',
      submenu: [
        { role: 'togglefullscreen', label: 'Tam ekran' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Normal boyut' },
        { role: 'zoomIn', label: 'Yakınlaştır' },
        { role: 'zoomOut', label: 'Uzaklaştır' },
        { type: 'separator' },
        {
          label: 'Önbelleği temizle ve yeniden yükle',
          click: () => void clearCachesAndReload(),
        },
        { type: 'separator' },
        { role: 'toggleDevTools', label: 'Geliştirici araçları' },
      ],
    },
    {
      label: 'Yardım',
      submenu: [
        {
          label: 'Tarayıcıda aç',
          click: () => openExternal(APP_URL),
        },
        { label: `Sürüm ${app.getVersion()}`, enabled: false },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

ipcMain.on('murekkep:open-note', (_event, id) => {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) return
  const target = showMain()
  const separator = APP_URL.includes('?') ? '&' : '?'
  void target.loadURL(`${APP_URL}${separator}open=${encodeURIComponent(id)}`)
})

ipcMain.on('murekkep:open-capture', () => {
  void showMain().loadURL(captureUrl())
})

ipcMain.on('murekkep:widget-mode', (_event, mode) => {
  if (mode === 'desktop' || mode === 'top') setWidgetMode(mode)
})

ipcMain.on('murekkep:clear-cache', () => void clearCachesAndReload())

ipcMain.handle('murekkep:widget-mode-get', () => widgetMode)

/**
 * The HUD's system widget. CPU load is the idle delta since the previous poll,
 * which is the only reading Windows gives Node without native modules.
 */
let previousCpuTimes = os.cpus().map((cpu) => cpu.times)

ipcMain.handle('murekkep:system-stats', () => {
  const cpus = os.cpus()
  let idle = 0
  let total = 0
  cpus.forEach((cpu, index) => {
    const before = previousCpuTimes[index] ?? cpu.times
    const now = cpu.times
    idle += now.idle - before.idle
    total +=
      now.user + now.nice + now.sys + now.idle + now.irq -
      (before.user + before.nice + before.sys + before.idle + before.irq)
  })
  previousCpuTimes = cpus.map((cpu) => cpu.times)

  let disk = {}
  try {
    const root =
      process.platform === 'win32' ? `${process.env.SystemDrive ?? 'C:'}\\` : '/'
    const stat = fs.statfsSync(root)
    disk = {
      diskTotal: stat.blocks * stat.bsize,
      diskFree: stat.bavail * stat.bsize,
    }
  } catch {
    // Older Node builds or a restricted drive: the widget shows no disk row.
  }

  return {
    cpuCores: cpus.length,
    cpuLoad: total > 0 ? Math.round((1 - idle / total) * 100) : 0,
    ramTotal: os.totalmem(),
    ramFree: os.freemem(),
    ...disk,
  }
})

// Page bundles from 1.1 only knew the boolean always-on-top switch.
ipcMain.on('murekkep:widget-top', (_event, onTop) => {
  setWidgetMode(onTop ? 'top' : 'desktop')
})

ipcMain.handle('murekkep:print', async () => {
  if (!win) return { ok: false }
  return new Promise((resolve) => {
    win.webContents.print(
      { silent: false, printBackground: false },
      (success, reason) => {
        resolve({ ok: success, canceled: !success && reason === 'cancelled' })
      },
    )
  })
})

ipcMain.handle('murekkep:save-pdf', async (_event, suggestedName) => {
  if (!win) return { ok: false }
  const name =
    typeof suggestedName === 'string' && suggestedName.trim()
      ? suggestedName
      : 'not.pdf'
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'PDF olarak kaydet',
    defaultPath: path.join(app.getPath('documents'), name),
    filters: [{ name: 'PDF belgesi', extensions: ['pdf'] }],
  })
  if (canceled || !filePath) return { ok: false, canceled: true }
  try {
    // Let the print layout mount before the snapshot is taken.
    await new Promise((resolve) => setTimeout(resolve, 250))
    const pdf = await win.webContents.printToPDF({
      printBackground: false,
      pageSize: 'A4',
    })
    await writeFile(filePath, pdf)
    return { ok: true }
  } catch {
    return { ok: false }
  }
})

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    if (argv.includes('--widget')) {
      openWidget()
      return
    }
    if (!win) createWindow()
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })

  app.whenReady().then(async () => {
    widgetMode = readWidgetMode()
    // An old page bundle can outlive a deploy in the service-worker cache;
    // clearing it once per shell version keeps the window from staying empty.
    await resetStaleWebCache()
    // “Panodan al” needs the clipboard permission; nothing else is granted.
    session.defaultSession.setPermissionRequestHandler(
      (_contents, permission, callback) => {
        callback(
          permission === 'clipboard-read' ||
            permission === 'clipboard-sanitized-write',
        )
      },
    )
    if (WIDGET_ONLY) openWidget()
    else createWindow()
    buildMenu()
    createTray()
    registerCaptureShortcut()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('will-quit', () => {
  stopPinLoop()
  globalShortcut.unregisterAll()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
