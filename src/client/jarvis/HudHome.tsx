/**
 * Jarvis Komuta Merkezi (HUD)
 * ---------------------------------------------------------------------------
 * The shell is no longer "sidebar + content". It is a cockpit:
 *
 *   · A floating glass dock at the bottom is the only navigation.
 *   · The centre of the screen is a live instrument: greeting, ticking clock,
 *     weather and counters.
 *   · Draggable widgets sit in a board beside the instrument; notes live
 *     in the library, never as cards on the home screen.
 *
 * Everything here is presentation. Notes, folders and sync come from the
 * existing store through props — no Supabase code is touched.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AnimatePresence, motion, useSpring } from 'motion/react'
import type { AuthUser, Note } from '../../shared/types'
import type { SyncStatus } from '../useNotes'
import type { City } from '../cities'
import { WeatherModal } from '../WeatherModal'
import { rounded, useWeather, weatherLook, weekdayShort } from '../weather'
import { HudAtmosphere } from './HudAtmosphere'
import { HudQuickCapture, type HudCaptureTarget } from './HudQuickCapture'
import { noteTasks } from '../taskList'
import { CalendarModal } from '../CalendarModal'
import { HudSkeleton, useHudIntro } from './hudKit'
import { HudClock } from './widgets/components'
import { DRAG_HELP_ID, WidgetDrag } from './widgets/board'
import { FocusProfiles } from './widgets/FocusProfiles'
import {
  DEFAULT_WIDGETS,
  profilesFor,
  useHudLayout,
  WIDGET_TIERS,
  type HudLayout,
  type WidgetId,
} from './widgets/layout'
import {
  WIDGET_BY_ID,
  WIDGET_CATALOG,
  type WidgetContext,
} from './widgets/registry'
import { firstName, SPRING } from './widgets/shared'

const sameWidgets = (left: WidgetId[], right: WidgetId[]): boolean =>
  left.length === right.length && left.every((id, index) => id === right[index])

const profileNameExists = (
  profiles: { id: string; name: string }[],
  name: string,
  exceptId?: string,
): boolean => {
  const needle = name.trim().toLocaleLowerCase('tr')
  return profiles.some(
    (profile) =>
      profile.id !== exceptId &&
      profile.name.trim().toLocaleLowerCase('tr') === needle,
  )
}

/* ------------------------------ morning brief ----------------------------- */

/**
 * One line for the start of the day: the greeting, what the notes hold and the
 * weather outside, woven together so the core does not need three cards.
 */
function MorningBriefing({
  city,
  weather,
  openTasks,
}: {
  city: City
  weather: ReturnType<typeof useWeather>['data']
  openTasks: number
}) {
  const look = weather
    ? weatherLook(weather.current.weatherCode, weather.current.isDay)
    : null
  const tasks =
    openTasks === 0
      ? 'Açık görevin yok'
      : `Bugün ${openTasks} görevin var`
  const sky = weather && look
    ? `${city.name}'de hava ${rounded(weather.current.temperature)} derece ve ${look.label.toLocaleLowerCase('tr-TR')}`
    : `${city.name} için hava durumu alınıyor`

  return (
    <p className="hud-brief">
      <span className="hud-brief__dot" aria-hidden="true" />
      <span>
        <strong>Günün özeti</strong> · {tasks}, {sky}. Harika bir gün!
      </span>
    </p>
  )
}

export function HudHome({
  user,
  taskNotes,
  total,
  counts,
  notebooks,
  status,
  pending,
  onNew,
  onLibrary,
  onSearch,
  onOpenTask,
  onOpenTasks,
  calendarOpen,
  onOpenCalendar,
  onCloseCalendar,
  weatherOpen,
  onOpenWeather,
  onCloseWeather,
  pickerOpen,
  onTogglePicker,
  onClosePicker,
  onToggleTask,
  onAddTask,
  exitDay,
  onExitDay,
  onExitBody,
  onQuickCapture,
  shoppingCapture,
  city,
  hudLayout,
  onHudLayoutChange,
}: {
  user: AuthUser
  taskNotes: Note[]
  total: number
  counts: Record<string, number>
  notebooks: [string, number][]
  status: SyncStatus
  pending: number
  onNew: () => void
  onLibrary: () => void
  onSearch: () => void
  onOpenTask: (noteId: string) => void
  onOpenTasks: () => void
  calendarOpen: boolean
  onOpenCalendar: () => void
  onCloseCalendar: () => void
  weatherOpen: boolean
  onOpenWeather: () => void
  onCloseWeather: () => void
  pickerOpen: boolean
  onTogglePicker: () => void
  onClosePicker: () => void
  onToggleTask: (noteId: string, index: number) => void
  onAddTask: (text: string) => void
  exitDay?: string
  onExitDay: (day: string) => void
  onExitBody: (body: string) => void
  onQuickCapture: (target: HudCaptureTarget, text: string) => void
  /** True when the Android bridge can write straight to the phone's Korb. */
  shoppingCapture: boolean
  city: City
  /** The account's board; `undefined` until the prefs read lands. */
  hudLayout?: HudLayout
  onHudLayoutChange: (next: HudLayout) => void
}) {
  const intro = useHudIntro()
  const {
    data: weather,
    failed: weatherFailed,
    refreshing: weatherRefreshing,
    refresh: refreshWeather,
  } = useWeather(city)
  const boardRef = useRef<HTMLDivElement | null>(null)
  const hudRef = useRef<HTMLDivElement | null>(null)
  const [layout, updateLayout] = useHudLayout(hudLayout, onHudLayoutChange)
  const [captureOpen, setCaptureOpen] = useState(false)
  const { positions, sizes, enabled } = layout
  const profiles = profilesFor(layout)
  const activeProfile =
    profiles.find((profile) => profile.id === layout.activeProfile) ?? null
  const profileDirty = activeProfile
    ? !sameWidgets(activeProfile.widgets, enabled)
    : false
  const tiltX = useSpring(0, { stiffness: 120, damping: 18, mass: 0.7 })
  const tiltY = useSpring(0, { stiffness: 120, damping: 18, mass: 0.7 })
    const canTilt = useMemo(
    () =>
      window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  )
  // Backdrop blur and orbit motion are cheap when the page is still, but
  // expensive over a moving canvas on a 120/144 Hz phone. A coarse pointer
  // keeps the flat, opaque card surfaces for the whole session: restoring the
  // glass after a scroll re-rasters every card in one burst just as the finger
  // lifts, which is the hitch the delayed restore could not remove. Pointer
  // devices keep the glass look and only drop it while the HUD moves.
  //
  // The class is armed from touchstart / wheel before the first scrolled frame
  // instead of waiting for the scroll event, and released once the surface has
  // been quiet for a moment. Rewriting an unchanged class would invalidate
  // style on every scroll frame, so only the transition touches it.
  useEffect(() => {
    const hud = hudRef.current
    if (!hud) return
    const touch = window.matchMedia('(hover: none) and (pointer: coarse)').matches
    const quiet = touch ? 220 : 150
    const prearm = touch ? 220 : 130
    let timer = 0
    const hold = (settleMs: number) => {
      window.clearTimeout(timer)
      if (!hud.classList.contains('is-scrolling'))
        hud.classList.add('is-scrolling')
      timer = window.setTimeout(() => {
        hud.classList.remove('is-scrolling')
      }, settleMs)
    }
    const onArm = () => hold(prearm)
    const onScroll = () => hold(quiet)
    hud.addEventListener('touchstart', onArm, { passive: true })
    hud.addEventListener('wheel', onArm, { passive: true })
    hud.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      hud.removeEventListener('touchstart', onArm)
      hud.removeEventListener('wheel', onArm)
      hud.removeEventListener('scroll', onScroll)
      window.clearTimeout(timer)
      hud.classList.remove('is-scrolling')
    }
  }, [])

  const moveWidget = useCallback(
    (id: string, x: number, y: number) => {
      updateLayout((current) => ({
        ...current,
        positions: { ...current.positions, [id]: { x, y } },
      }))
    },
    [updateLayout],
  )

  const toggleWidgetSize = useCallback(
    (id: string) => {
      updateLayout((current) => {
        const sizesNext = { ...current.sizes }
        const expanding = !sizesNext[id]
        if (expanding) sizesNext[id] = true
        else delete sizesNext[id]
        // Only expansion needs a natural grid slot: a previous drag offset
        // could make the larger card overlap its neighbours. Shrinking keeps
        // the slot.
        let positionsNext = current.positions
        if (expanding && id in positionsNext) {
          positionsNext = { ...positionsNext }
          delete positionsNext[id]
        }
        return { ...current, sizes: sizesNext, positions: positionsNext }
      })
    },
    [updateLayout],
  )

  const resetLayout = useCallback(() => {
    updateLayout((current) => ({
      ...current,
      positions: {},
      sizes: {},
      enabled: [...DEFAULT_WIDGETS],
      activeProfile: null,
    }))
  }, [updateLayout])

  const addWidget = useCallback(
    (id: WidgetId) => {
      updateLayout((current) =>
        current.enabled.includes(id)
          ? current
          : { ...current, enabled: [...current.enabled, id] },
      )
    },
    [updateLayout],
  )

  const removeWidget = useCallback(
    (id: WidgetId) => {
      updateLayout((current) => ({
        ...current,
        enabled: current.enabled.filter((item) => item !== id),
      }))
    },
    [updateLayout],
  )

  const applyProfile = useCallback(
    (id: string | null) => {
      updateLayout((current) => {
        if (!id) {
          return {
            ...current,
            enabled: [...DEFAULT_WIDGETS],
            activeProfile: null,
          }
        }
        const profile = profilesFor(current).find((item) => item.id === id)
        if (!profile) return current
        return {
          ...current,
          enabled: [...profile.widgets],
          activeProfile: profile.id,
        }
      })
    },
    [updateLayout],
  )

  const createProfile = useCallback(
    (name: string): string | null => {
      const clean = name.trim().slice(0, 28)
      if (!clean) return 'Profil adı gerekli.'
      if (profileNameExists(profiles, clean)) {
        return 'Bu adda bir profil zaten var.'
      }
      const id = `focus-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 6)}`
      updateLayout((current) => ({
        ...current,
        focusProfiles: [
          ...profilesFor(current),
          { id, name: clean, widgets: [...current.enabled] },
        ],
        activeProfile: id,
      }))
      return null
    },
    [profiles, updateLayout],
  )

  const renameProfile = useCallback(
    (id: string, name: string): string | null => {
      const clean = name.trim().slice(0, 28)
      if (!clean) return 'Profil adı gerekli.'
      if (profileNameExists(profiles, clean, id)) {
        return 'Bu adda bir profil zaten var.'
      }
      updateLayout((current) => ({
        ...current,
        focusProfiles: profilesFor(current).map((profile) =>
          profile.id === id ? { ...profile, name: clean } : profile,
        ),
      }))
      return null
    },
    [profiles, updateLayout],
  )

  const saveProfile = useCallback(() => {
    updateLayout((current) => {
      if (!current.activeProfile) return current
      return {
        ...current,
        focusProfiles: profilesFor(current).map((profile) =>
          profile.id === current.activeProfile
            ? { ...profile, widgets: [...current.enabled] }
            : profile,
        ),
      }
    })
  }, [updateLayout])

  const deleteProfile = useCallback(() => {
    if (!activeProfile) return
    if (!window.confirm(`“${activeProfile.name}” profili silinsin mi?`)) return
    updateLayout((current) => ({
      ...current,
      focusProfiles: profilesFor(current).filter(
        (profile) => profile.id !== activeProfile.id,
      ),
      enabled: [...DEFAULT_WIDGETS],
      activeProfile: null,
    }))
  }, [activeProfile, updateLayout])

  const position = (id: string) => positions[id] ?? { x: 0, y: 0 }
  const sizeProps = (id: string) => ({
    expanded: Boolean(sizes[id]),
    onToggleSize: toggleWidgetSize,
  })

  const openTimer = useCallback(() => {
    const reveal = () => {
      document
        .getElementById('hud-widget-pomodoro')
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
    if (enabled.includes('pomodoro')) {
      reveal()
      return
    }
    // The timer is an existing card rather than a separate route. If it was
    // removed from the board, put it back before taking the user to it.
    addWidget('pomodoro')
    window.requestAnimationFrame(() => window.requestAnimationFrame(reveal))
  }, [addWidget, enabled])

  const widgetContext: WidgetContext = {
    city,
    weather,
    notebooks,
    total,
    counts,
    status,
    pending,
    taskNotes,
    onLibrary,
    onSearch,
    onOpenCalendar,
    onOpenTask,
    onOpenTasks,
    onOpenTimer: openTimer,
    onToggleTask,
    onAddTask,
    exitDay,
    onExitDay,
    onExitBody,
  }

  const widget = (id: WidgetId) => WIDGET_BY_ID[id].render(widgetContext)

  const openTasks = useMemo(
    () =>
      taskNotes.reduce(
        (sum, note) =>
          note.deleted
            ? sum
            : sum +
              noteTasks(note).filter((task) => task.text && !task.done).length,
        0,
      ),
    [taskNotes],
  )

  return (
    <div className="hud" ref={hudRef}>
      <HudAtmosphere
        weatherCode={weather?.current.weatherCode ?? -1}
        isDay={weather?.current.isDay ?? false}
      />
      <div className="hud__stage">
        {/* No opacity on the core: its first paint is the page's LCP, so only
            the transform settles in. */}
        <motion.section
          className="hud-core"
          initial={intro ? { y: 30, scale: 0.97 } : false}
          animate={{ y: 0, scale: 1 }}
          transition={intro ? { ...SPRING, delay: 0.05 } : undefined}
          style={
            canTilt
              ? { rotateX: tiltX, rotateY: tiltY, transformPerspective: 1200 }
              : undefined
          }
          onPointerMove={
            canTilt
              ? (event) => {
                  const box = event.currentTarget.getBoundingClientRect()
                  if (!box.width || !box.height) return
                  tiltY.set(((event.clientX - box.left) / box.width - 0.5) * 4)
                  tiltX.set(((event.clientY - box.top) / box.height - 0.5) * -3)
                }
              : undefined
          }
          onPointerLeave={
            canTilt
              ? () => {
                  tiltX.set(0)
                  tiltY.set(0)
                }
              : undefined
          }
        >
          <span className="hud-core__aura" aria-hidden="true" />
          <span className="hud-orbit" aria-hidden="true">
            <span className="hud-orbit__ring hud-orbit__ring--outer">
              <span className="hud-orbit__satellite" />
            </span>
            <span className="hud-orbit__ring hud-orbit__ring--inner">
              <span className="hud-orbit__satellite hud-orbit__satellite--alt" />
            </span>
            <span className="hud-orbit__cross" />
          </span>
          <HudClock name={firstName(user)} city={city} />

          <MorningBriefing
            city={city}
            weather={weather}
            openTasks={openTasks}
          />

          <div className="hud-panels">
            <div className="hud-panel hud-panel--weather hud-weather">
              <button
                type="button"
                className="hud-weather__open"
                onClick={onOpenWeather}
                aria-haspopup="dialog"
              >
                <span className="sr-only">
                  Detaylı hava durumu ve 7 günlük tahmin:{' '}
                </span>
                <span className="hud-weather__now">
                  <span className="hud-panel__glyph" aria-hidden="true">
                    {weather
                      ? weatherLook(weather.current.weatherCode, weather.current.isDay).glyph
                      : '◌'}
                  </span>
                  <span className="hud-weather__reading">
                    <strong>
                      {weather ? `${rounded(weather.current.temperature)}°` : '—°'}
                      <small>{weather ? 'C' : ''}</small>
                    </strong>
                    <span className="hud-weather__condition">
                      {weather
                        ? `${weatherLook(weather.current.weatherCode, weather.current.isDay).label} · ${rounded(weather.current.windSpeed)} km/sa`
                        : weatherFailed
                          ? 'Hava durumu alınamadı'
                          : <HudSkeleton inline />}
                    </span>
                    {weather?.daily[0] && (
                      <span className="hud-weather__range">
                        Bugün ↑ {rounded(weather.daily[0].max)}° · ↓{' '}
                        {rounded(weather.daily[0].min)}°
                      </span>
                    )}
                  </span>
                </span>

                {weather && (
                  <span className="hud-weather__week" aria-hidden="true">
                    {weather.daily.slice(0, 7).map((day, index) => {
                      const look = weatherLook(day.weatherCode)
                      return (
                        <span
                          className={
                            index === 0
                              ? 'hud-weather__day is-today'
                              : 'hud-weather__day'
                          }
                          key={day.date}
                        >
                          <em>{index === 0 ? 'Bugün' : weekdayShort(day.date, city.tz)}</em>
                          <span
                            className={`hud-weather__glyph is-${look.tone}`}
                            aria-hidden="true"
                          >
                            {look.glyph}
                          </span>
                          <b>{rounded(day.max)}°</b>
                          <small>{rounded(day.min)}°</small>
                        </span>
                      )
                    })}
                  </span>
                )}

              </button>

              <div className="hud-weather__foot">
                <span className="hud-weather__hint">
                  {weatherFailed
                    ? weather
                      ? 'Güncelleme başarısız'
                      : 'Veri alınamadı'
                    : weather
                      ? '7 günlük tahmin ve detay ↗'
                      : <HudSkeleton inline />}
                </span>
                {weatherFailed && (
                  <button
                    type="button"
                    className="hud-weather__retry"
                    onClick={refreshWeather}
                    disabled={weatherRefreshing}
                    aria-label="Hava durumunu yeniden dene"
                  >
                    {weatherRefreshing ? 'Deneniyor…' : 'Yenile ↻'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="hud-actions">
            <motion.button
              type="button"
              className="hud-btn hud-btn--primary"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
              onClick={onNew}
            >
              <span aria-hidden="true">＋</span> Yeni not
            </motion.button>
            <motion.button
              type="button"
              className="hud-btn"
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => setCaptureOpen(true)}
            >
              <span aria-hidden="true">✎</span> Hızlı yakala
            </motion.button>
          </div>

          <p className="hud-sync" data-status={status}>
            <span aria-hidden="true" />
            {status === 'syncing'
              ? 'Senkronize ediliyor…'
              : status === 'error'
                ? 'Bağlantı hatası'
                : pending > 0
                  ? `${pending} değişiklik bekliyor`
                  : 'Senkron'}
          </p>
        </motion.section>

        <section className="hud-board" aria-label="Kokpit widget'ları">
          <p id={DRAG_HELP_ID} className="sr-only">
            Widget'ı klavyeyle taşımak için tutma alanına odaklan ve yön
            tuşlarını kullan. Her basış 8, Shift ile 32 piksel kaydırır. Konum
            otomatik kaydedilir.
          </p>
          <header className="hud-board__head">
            <div>
              <p className="hud-board__eyebrow">Kokpit</p>
              <h2 className="hud-board__title">Widget'lar</h2>
            </div>
            <div className="hud-board__tools">
              <button
                type="button"
                className="hud-board__add"
                aria-expanded={pickerOpen}
                onClick={onTogglePicker}
              >
                + Widget ekle
              </button>
              <button
                type="button"
                className="hud-board__reset"
                onClick={resetLayout}
                title="Widget konumlarını, boyutlarını ve listesini sıfırla"
              >
                Sıfırla
              </button>
            </div>
          </header>

          <FocusProfiles
            profiles={profiles}
            activeProfile={activeProfile?.id ?? null}
            dirty={profileDirty}
            onApply={applyProfile}
            onCreate={createProfile}
            onRename={renameProfile}
            onSave={saveProfile}
            onDelete={deleteProfile}
          />

          <AnimatePresence initial={false}>
            {pickerOpen && (
              <motion.div
                className="hud-widget-picker"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2 }}
              >
                <p className="hud-widget-picker__head">
                  <strong>Kokpite ekle</strong>
                  <button type="button" onClick={onClosePicker}>
                    Kapat
                  </button>
                </p>
                <ul>
                  {WIDGET_CATALOG.filter(
                    (item) => !enabled.includes(item.id),
                  ).map((item) => (
                    <li key={item.id}>
                      <button type="button" onClick={() => addWidget(item.id)}>
                        <strong>
                          <span
                            className="hud-widget-picker__glyph"
                            aria-hidden="true"
                          >
                            {item.glyph}
                          </span>
                          {item.title}
                        </strong>
                        <small>{item.hint}</small>
                        <span aria-hidden="true">+</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {WIDGET_CATALOG.every((item) => enabled.includes(item.id)) && (
                  <p className="hud-mini__empty">Tüm widget'lar kokpitte.</p>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          <div className="hud-board__grid" ref={boardRef}>
            {enabled.map((id) => (
              <WidgetDrag
                key={id}
                id={id}
                boardRef={boardRef}
                position={position(id)}
                onMove={moveWidget}
                onRemove={() => removeWidget(id)}
                {...sizeProps(id)}
                tier={WIDGET_TIERS[id]}
              >
                {widget(id)}
              </WidgetDrag>
            ))}
            {enabled.length === 0 && (
              <p className="hud-board__empty">
                Kokpit boş. “Widget ekle” ile bir kart seç.
              </p>
            )}
          </div>
        </section>
      </div>
      {calendarOpen && (
        <CalendarModal
          city={city}
          onClose={onCloseCalendar}
        />
      )}
      {weatherOpen && (
        <WeatherModal
          city={city}
          weather={weather}
          failed={weatherFailed}
          refreshing={weatherRefreshing}
          onRetry={refreshWeather}
          onClose={onCloseWeather}
        />
      )}
      {captureOpen && (
        <HudQuickCapture
          showShopping={shoppingCapture}
          onClose={() => setCaptureOpen(false)}
          onSave={(target, text) => {
            onQuickCapture(target, text)
            setCaptureOpen(false)
          }}
        />
      )}
    </div>
  )
}

/* ------------------------------ Metis modal ------------------------------ */

/** Glass "coming soon" dialog for the Metis Suite modules. */
export function MetisSoon({
  module,
  onClose,
}: {
  module: string | null
  onClose: () => void
}) {
  useEffect(() => {
    if (!module) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [module, onClose])

  // Rendered conditionally (no exit phase) so closing never depends on an
  // animation frame that a backgrounded window would never deliver.
  if (!module) return null

  return (
        <motion.div
          className="metis-layer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          onClick={onClose}
        >
          <motion.div
            className="metis-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="metis-title"
            initial={{ opacity: 0, scale: 0.9, y: 26 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 24 }}
            onClick={(event) => event.stopPropagation()}
          >
            <span className="metis-modal__glow" aria-hidden="true" />
            <span className="metis-modal__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                {module === 'E-posta' ? ICONS.mail : ICONS.calendar}
              </svg>
            </span>
            <p className="metis-modal__eyebrow">Metis Suite · {module}</p>
            <h2 id="metis-title">Bağlantı hazırlanıyor…</h2>
            <p className="metis-modal__body">
              {module === 'E-posta'
                ? 'Metis Suite bağlandığında gelen kutun bu panelde, notlarının yanında olacak.'
                : 'Metis Suite bağlandığında randevuların ve hatırlatıcıların bu panelde görünecek.'}
            </p>
            <span className="metis-modal__badge">Çok Yakında</span>
            <button
              type="button"
              className="metis-modal__close"
              onClick={onClose}
            >
              Kapat
            </button>
          </motion.div>
        </motion.div>
  )
}

/* ---------------------------------- dock --------------------------------- */

const ICONS: Record<string, ReactNode> = {
  home: (
    <>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5.5 9.5V20h13V9.5" />
      <path d="M10 20v-5.5h4V20" />
    </>
  ),
  notes: (
    <>
      <rect x="4" y="3.5" width="16" height="17" rx="3" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="m4 7 8 6 8-6" />
    </>
  ),
  outlook: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <path d="M3.5 6.5 12 13l8.5-6.5" />
      <circle cx="7.5" cy="13.5" r="1.8" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15" rx="3" />
      <path d="M8 3v4M16 3v4M3.5 10h17" />
    </>
  ),
  markets: (
    <>
      <path d="M3.5 17.5 9 12l3.5 3.5L20 7" />
      <path d="M15.5 7H20v4.5" />
    </>
  ),
  shop: (
    <>
      <path d="M5.5 8h13l-1 12h-11l-1-12Z" />
      <path d="M9 8V6.5a3 3 0 0 1 6 0V8" />
    </>
  ),
  drive: (
    <>
      <path d="M7 18h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.5-1.6A4.4 4.4 0 0 0 7 18Z" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M18.4 5.6l-1.7 1.7M7.3 16.7l-1.7 1.7" />
    </>
  ),
  sync: (
    <>
      <path d="M4 12a8 8 0 0 1 16 0" />
      <path d="M7.5 15a4.5 4.5 0 0 1 9 0" />
      <circle cx="12" cy="18.5" r="1" />
    </>
  ),
  power: (
    <>
      <path d="M12 3v8" />
      <path d="M6.5 6a8 8 0 1 0 11 0" />
    </>
  ),
}

/** One spring for the lift and the magnification, so they never drift. */
const DOCK_SPRING = { type: 'spring', stiffness: 420, damping: 22 } as const

function DockIcon({
  label,
  icon,
  onClick,
  href,
  active,
  dot,
}: {
  label: string
  icon: keyof typeof ICONS
  onClick?: () => void
  href?: string
  active?: boolean
  dot?: boolean
}) {
  const body = (
    <>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {ICONS[icon]}
      </svg>
      {dot && <span className="hud-dock__dot" aria-hidden="true" />}
    </>
  )

  return (
    <motion.div
      className="hud-dock__item"
      whileHover={{ y: -8 }}
      transition={DOCK_SPRING}
    >
      {/* The magnification lives on this inner lift: scaling the item itself
          also scaled the tooltip, which read as a blurred, drifting label. */}
      <motion.div
        className="hud-dock__lift"
        whileHover={{ scale: 1.18 }}
        whileTap={{ scale: 0.94 }}
        transition={DOCK_SPRING}
      >
        {href ? (
          <a
            className="hud-dock__btn"
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            title={label}
          >
            {body}
            <span className="sr-only"> (yeni sekmede açılır)</span>
          </a>
        ) : (
          <button
            type="button"
            className={`hud-dock__btn${active ? ' is-active' : ''}`}
            onClick={onClick}
            aria-label={label}
            title={label}
            aria-pressed={active}
          >
            {body}
          </button>
        )}
      </motion.div>
      <span className="hud-dock__label">{label}</span>
    </motion.div>
  )
}

export function HudDock({
  user,
  notesOnly,
  libraryOpen,
  editing,
  status,
  pending,
  onHome,
  onLibrary,
  onSearch,
  onSettings,
  onSync,
  onCalendar,
    financeOpen,
  onFinance,
  onShopping,
  driveUrl,
  gmailUrl,
  outlookUrl,
  accountOpen,
  onToggleAccount,
  onCloseAccount,
  onSignOut,
}: {
  user: AuthUser
  /** The notes-only app has no Jarvis modules, so only notes stay in the dock. */
  notesOnly?: boolean
  libraryOpen: boolean
  editing: boolean
  status: SyncStatus
  pending: number
  onHome: () => void
  onLibrary: () => void
  onSearch: () => void
  onSettings: () => void
  onSync: () => void
  onCalendar: () => void
  financeOpen: boolean
  onFinance: () => void
  onShopping: () => void
  driveUrl: string
  gmailUrl: string
  outlookUrl: string
  accountOpen: boolean
  onToggleAccount: () => void
  onCloseAccount: () => void
  onSignOut: () => Promise<void>
}) {
  const accountRef = useRef<HTMLDivElement | null>(null)
  // Mounting again on every return from the notes screen used to replay the
  // slide-in and make the dock bounce under the pointer.
  const intro = useHudIntro('dock')

  useEffect(() => {
    if (!accountOpen) return
    const close = (event: PointerEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) {
        onCloseAccount()
      }
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [accountOpen])

  const initials = (user.name || user.email)
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase('tr-TR'))
    .join('')

  const offline = status === 'offline'
  const unsynced = offline || status === 'error'

  return (
    <motion.nav
      className="hud-dock"
      aria-label="Jarvis navigasyonu"
      initial={intro ? { y: 90, opacity: 0 } : false}
      animate={{ y: 0, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 170, damping: 20, delay: 0.12 }}
    >
      <DockIcon label="Notlar" icon="notes" onClick={onLibrary} active={libraryOpen} dot={libraryOpen} />
      {!notesOnly && (
        <>
          <DockIcon label="Komuta" icon="home" onClick={onHome} dot={!libraryOpen && !editing} />
          <DockIcon label="Ara" icon="search" onClick={onSearch} />
          <span className="hud-dock__sep" aria-hidden="true" />
          <DockIcon label="Takvim" icon="calendar" onClick={onCalendar} />
          <DockIcon
            label="Finans"
            icon="markets"
            onClick={onFinance}
            active={financeOpen}
          />
          <DockIcon
            label="Alışveriş"
            icon="shop"
            onClick={onShopping}
          />
          <DockIcon label="Drive" icon="drive" href={driveUrl} />
        </>
      )}
      <span className="hud-dock__sep" aria-hidden="true" />
      <DockIcon label="Ayarlar" icon="settings" onClick={onSettings} />
      <DockIcon
        label={
          unsynced
            ? offline
              ? 'Çevrimdışı'
              : 'Eşitlenemedi'
            : pending
              ? `${pending} bekliyor`
              : 'Eşitlendi'
        }
        icon="sync"
        onClick={onSync}
      />
      <div className="hud-dock__account" ref={accountRef}>
        <motion.button
          type="button"
          className="hud-avatar"
          whileHover={{ scale: 1.1 }}
          whileTap={{ scale: 0.95 }}
          aria-label="Hesap"
          onClick={onToggleAccount}
        >
          {initials || 'J'}
        </motion.button>
        <AnimatePresence>
          {accountOpen && (
            <motion.div
              className="hud-account"
              initial={{ opacity: 0, y: 10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 320, damping: 26 }}
            >
              <strong>{user.name || 'Jarvis'}</strong>
              <small>{user.email}</small>
              <span className="hud-account__label">Postalar</span>
              <a href={gmailUrl} target="_blank" rel="noreferrer noopener">
                Gmail <span aria-hidden="true">↗</span>
                <span className="sr-only"> (yeni sekmede açılır)</span>
              </a>
              <a href={outlookUrl} target="_blank" rel="noreferrer noopener">
                Outlook <span aria-hidden="true">↗</span>
                <span className="sr-only"> (yeni sekmede açılır)</span>
              </a>
              <button type="button" onClick={onSettings}>
                Ayarlar
              </button>
              <button
                type="button"
                className="is-danger"
                onClick={() => {
                  onCloseAccount()
                  if (window.confirm('Jarvis oturumunu kapatmak istiyor musun?')) {
                    void onSignOut()
                  }
                }}
              >
                Çıkış yap
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.nav>
  )
}
