import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useModalDialog } from './useDialog'
import type { WeatherForecast } from '../shared/types'
import type { City } from './cities'
import {
  clockLabel,
  dayAndMonth,
  rounded,
  timeText,
  weatherLook,
  weekdayShort,
} from './weather'

/**
 * The detailed weather sheet opened by the HUD tile. It reads the same
 * WeatherForecast the tile already has, so opening it never triggers a second
 * network request.
 */
export function WeatherModal({
  city,
  weather,
  failed,
  refreshing,
  onRetry,
  onClose,
}: {
  city: City
  weather: WeatherForecast | null
  failed: boolean
  refreshing: boolean
  onRetry: () => void
  onClose: () => void
}) {
  const { dialogRef, dialogProps } = useModalDialog(onClose)
  /** Which day the sheet details: 0 is today, the rest come from `daily`. */
  const [selected, setSelected] = useState(0)

  const current = weather?.current ?? null
  const today = weather?.daily[0] ?? null
  const picked = weather?.daily[selected] ?? null
  const look = current
    ? weatherLook(current.weatherCode, current.isDay)
    : null
  const hours = useMemo(() => {
    if (!weather) return []
    const day = weather.daily[selected]
    if (!day) return []
    const inDay = weather.hourly.filter(
      (hour) => hour.time.slice(0, 10) === day.date,
    )
    if (selected > 0) return inDay.slice(0, 24)
    // Today: only the hours still ahead, falling back to the whole day.
    const upcoming = inDay.filter((hour) => hour.time >= weather.current.time)
    return (upcoming.length ? upcoming : inDay).slice(0, 24)
  }, [weather, selected])

  const dayTitle = (index: number) => {
    const day = weather?.daily[index]
    if (!day) return ''
    return index === 0
      ? 'Bugün'
      : `${weekdayShort(day.date, city.tz)}, ${dayAndMonth(day.date, city.tz)}`
  }

  const pickedLook = picked ? weatherLook(picked.weatherCode) : null

  const numberText = (value: number | null | undefined, suffix = '') =>
    value === null || value === undefined ? '—' : `${rounded(value)}${suffix}`

  return createPortal(
    <dialog
      ref={dialogRef}
      className="modal weather-modal"
      aria-label={`${city.name} hava durumu`}
      {...dialogProps}
    >
      <button
        className="modal__scrim"
        aria-label="Kapat"
        tabIndex={-1}
        onClick={onClose}
      />
      <div className="modal__card weather-sheet">
        <header className="modal__head weather-sheet__head">
          <div>
            <p className="weather-sheet__eyebrow">Hava durumu · {city.name}</p>
            <h2>
              {current && look
                ? look.label
                : failed
                  ? 'Hava durumu alınamadı'
                  : 'Yükleniyor…'}
            </h2>
            <p className="weather-sheet__sub">
              {weather && picked && current
                ? `${dayTitle(selected)} ↑ ${rounded(picked.max)}° · ↓ ${rounded(picked.min)}° · Güncellendi ${clockLabel(weather.updatedAt, city.tz)}`
                : failed
                  ? 'Hava durumu servisine ulaşılamadı. “Yenile” ile tekrar deneyebilirsin.'
                  : 'Yedi günlük tahmin hazırlanıyor…'}
            </p>
          </div>
          <div className="weather-sheet__actions">
            <button
              type="button"
              className="icon-btn"
              onClick={onRetry}
              disabled={refreshing}
              aria-label={refreshing ? 'Hava durumu yenileniyor' : 'Hava durumunu yenile'}
              title={refreshing ? 'Yenileniyor…' : 'Yenile'}
              data-autofocus
            >
              <span
                className={`weather-refresh${refreshing ? ' is-spinning' : ''}`}
                aria-hidden="true"
              >
                ↻
              </span>
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="Kapat"
              title="Kapat"
            >
              ×
            </button>
          </div>
        </header>

        <div className="weather-sheet__body">
          {weather && current && look && today ? (
            <>
              {(failed || refreshing) && (
                <div
                  className={`weather-sheet__notice${failed ? ' is-error' : ''}`}
                  role="status"
                  aria-live="polite"
                >
                  <span>
                    {failed
                      ? 'Güncelleme alınamadı; mevcut tahmin gösteriliyor.'
                      : 'Hava durumu güncelleniyor…'}
                  </span>
                  {failed && (
                    <button
                      type="button"
                      className="weather-retry"
                      onClick={onRetry}
                      disabled={refreshing}
                    >
                      {refreshing ? 'Yeniden deneniyor…' : 'Yeniden dene'}
                    </button>
                  )}
                </div>
              )}

              <section className="weather-now" aria-label="Şu anki hava">
                <div className="weather-now__hero">
                  <span
                    className={`weather-now__glyph is-${look.tone}`}
                    aria-hidden="true"
                  >
                    {look.glyph}
                  </span>
                  <div>
                    <strong>
                      {rounded(current.temperature)}°<small>C</small>
                    </strong>
                    <span>{look.label}</span>
                    <p>Hissedilen {rounded(current.apparentTemperature)}°</p>
                  </div>
                </div>

                <dl className="weather-facts">
                  <div>
                    <dt>Rüzgâr</dt>
                    <dd>{numberText(current.windSpeed, ' km/sa')}</dd>
                  </div>
                  <div>
                    <dt>Hamle</dt>
                    <dd>{numberText(current.windGust, ' km/sa')}</dd>
                  </div>
                  <div>
                    <dt>Nem</dt>
                    <dd>{numberText(current.humidity, '%')}</dd>
                  </div>
                  <div>
                    <dt>Yağış</dt>
                    <dd>
                      {numberText(current.precipitation, ' mm')}
                      {today.precipitationProbability !== null && (
                        <small>
                          {Math.round(today.precipitationProbability)}%
                        </small>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Basınç</dt>
                    <dd>{numberText(current.pressure, ' hPa')}</dd>
                  </div>
                  <div>
                    <dt>UV</dt>
                    <dd>{numberText(today.uvIndexMax)}</dd>
                  </div>
                  <div>
                    <dt>Gün doğumu</dt>
                    <dd>{today.sunrise ? timeText(today.sunrise) : '—'}</dd>
                  </div>
                  <div>
                    <dt>Gün batımı</dt>
                    <dd>{today.sunset ? timeText(today.sunset) : '—'}</dd>
                  </div>
                </dl>
              </section>

              <section className="weather-hours" aria-label="Saatlik tahmin">
                <header className="weather-block__head">
                  <h3>Saatlik</h3>
                  <span>{dayTitle(selected)}</span>
                </header>
                <div className="weather-hours__strip">
                  {hours.length === 0 && (
                    <p className="hud-mini__empty">
                      Bu gün için saatlik veri yok.
                    </p>
                  )}
                  {hours.map((hour) => {
                    const hourLook = weatherLook(hour.weatherCode)
                    return (
                      <article className="weather-hour" key={hour.time}>
                        <time dateTime={hour.time}>{timeText(hour.time)}</time>
                        <span
                          className={`weather-hour__glyph is-${hourLook.tone}`}
                          aria-hidden="true"
                        >
                          {hourLook.glyph}
                        </span>
                        <strong>{rounded(hour.temperature)}°</strong>
                        <small>
                          {hour.precipitationProbability !== null
                            ? `☂ ${Math.round(hour.precipitationProbability)}%`
                            : ' '}
                        </small>
                      </article>
                    )
                  })}
                </div>
              </section>

              <section className="weather-days" aria-label="7 günlük tahmin">
                <header className="weather-block__head">
                  <h3>7 günlük tahmin</h3>
                  <span>{city.name}</span>
                </header>
                <div className="weather-days__list">
                  {weather.daily.slice(0, 7).map((day, index) => {
                    const dayLook = weatherLook(day.weatherCode)
                    return (
                      <button
                        type="button"
                        className={`weather-day${index === selected ? ' is-selected' : ''}`}
                        key={day.date}
                        aria-pressed={index === selected}
                        onClick={() => setSelected(index)}
                      >
                        <div className="weather-day__when">
                          <strong>
                            {index === 0
                              ? 'Bugün'
                              : weekdayShort(day.date, city.tz)}
                          </strong>
                          <small>{dayAndMonth(day.date, city.tz)}</small>
                        </div>
                        <span
                          className={`weather-day__glyph is-${dayLook.tone}`}
                          aria-hidden="true"
                        >
                          {dayLook.glyph}
                        </span>
                        <span className="weather-day__label">
                          {dayLook.label}
                        </span>
                        <span className="weather-day__rain">
                          {day.precipitationProbability !== null
                            ? `☂ ${Math.round(day.precipitationProbability)}%`
                            : '—'}
                        </span>
                        <span className="weather-day__temps">
                          <b>{rounded(day.max)}°</b>
                          <small>{rounded(day.min)}°</small>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>

              <section
                className="weather-picked"
                aria-live="polite"
                aria-label="Seçili gün ayrıntısı"
              >
                <header className="weather-block__head">
                  <h3>{dayTitle(selected)}</h3>
                  <span>{selected === 0 ? 'bugün' : 'seçili gün'}</span>
                </header>
                {picked && pickedLook && (
                  <div className="weather-picked__card">
                    <span
                      className={`weather-picked__glyph is-${pickedLook.tone}`}
                      aria-hidden="true"
                    >
                      {pickedLook.glyph}
                    </span>
                    <div className="weather-picked__main">
                      <strong>{pickedLook.label}</strong>
                      <p>
                        ↑ {rounded(picked.max)}° · ↓ {rounded(picked.min)}°
                      </p>
                    </div>
                    <ul className="weather-picked__facts">
                      <li>
                        <span>Yağış</span>
                        <b>
                          {picked.precipitationProbability !== null
                            ? `${Math.round(picked.precipitationProbability)}%`
                            : '—'}
                        </b>
                      </li>
                      <li>
                        <span>Yağış (mm)</span>
                        <b>
                          {picked.precipitationSum !== null
                            ? picked.precipitationSum.toLocaleString('tr-TR', {
                                maximumFractionDigits: 1,
                              })
                            : '—'}
                        </b>
                      </li>
                      <li>
                        <span>Rüzgâr</span>
                        <b>{numberText(picked.windSpeedMax, ' km/sa')}</b>
                      </li>
                      <li>
                        <span>UV</span>
                        <b>{numberText(picked.uvIndexMax)}</b>
                      </li>
                      <li>
                        <span>Gün doğumu</span>
                        <b>{picked.sunrise ? timeText(picked.sunrise) : '—'}</b>
                      </li>
                      <li>
                        <span>Gün batımı</span>
                        <b>{picked.sunset ? timeText(picked.sunset) : '—'}</b>
                      </li>
                    </ul>
                  </div>
                )}
              </section>
            </>
          ) : (
            <div className="weather-sheet__state">
              <span aria-hidden="true">{failed ? '◌' : '…'}</span>
              <strong>
                {failed ? 'Hava durumu alınamadı' : 'Hava durumu yükleniyor'}
              </strong>
              <p>
                {failed
                  ? 'Bağlantını kontrol edip yeniden deneyebilirsin.'
                  : 'Saatlik ve haftalık tahmin birazdan burada olacak.'}
              </p>
              {failed && (
                <button
                  type="button"
                  className="weather-retry"
                  onClick={onRetry}
                  disabled={refreshing}
                  aria-busy={refreshing}
                >
                  {refreshing ? 'Yeniden deneniyor…' : 'Yeniden dene ↻'}
                </button>
              )}
            </div>
          )}
        </div>

        <footer className="weather-sheet__foot">
          Veri:{' '}
          <a
            href="https://open-meteo.com/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Open-Meteo
            <span className="sr-only"> (yeni sekmede açılır)</span>
          </a>{' '}
          · DWD ICON, ECMWF ve yerel hava modelleri
        </footer>
      </div>
    </dialog>,
    document.body,
  )
}
