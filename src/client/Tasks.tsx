import { useEffect, useMemo, useState } from 'react'
import type { Note } from '../shared/types'
import { CalendarFeed } from './CalendarFeed'
import { noteTasks } from './taskList'

type Props = {
  notes: Note[]
  query: string
  onComplete: (note: Note, index: number) => void
  onDue: (note: Note, index: number, due: string | null) => void
  onOpen: (id: string) => void
}

type Period = 'all' | 'today' | 'overdue' | 'none'

const DAY = 86_400_000
const startOfDay = (value: number): number => {
  const date = new Date(value)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}
const isoDay = (value: number): string => {
  const date = new Date(value)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}
const dayLabel = (dueAt: number, today: number): string => {
  if (dueAt < today) return 'Gecikmiş'
  if (dueAt < today + DAY) return 'Bugün'
  return new Date(dueAt).toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'short',
  })
}

const REMIND_KEY = 'murekkep.task-reminder.v1'
const REMIND_DAY = 'murekkep.task-reminder.day'

/**
 * Every open checklist item across the library, grouped by notebook so a
 * shopping list and a work list do not blur together. A task can carry
 * `@2026-11-20` at the end of its line; the board turns that into a date chip,
 * a phone-calendar subscription and a once-a-day local summary while open.
 */
export function TaskBoard({ notes, query, onComplete, onDue, onOpen }: Props) {
  const [folder, setFolder] = useState('')
  const [tag, setTag] = useState('')
  const [period, setPeriod] = useState<Period>('all')
  const [remind, setRemind] = useState(() => {
    try {
      return window.localStorage.getItem(REMIND_KEY) === '1'
    } catch {
      return false
    }
  })
  const [notice, setNotice] = useState('')
  const today = startOfDay(Date.now())

  const open = useMemo(() => {
    const list: { note: Note; index: number; text: string; dueAt: number | null }[] =
      []
    for (const note of notes) {
      if (note.deleted) continue
      for (const task of noteTasks(note))
        if (!task.done && task.text)
          list.push({
            note,
            index: task.index,
            text: task.text,
            dueAt: task.dueAt,
          })
    }
    return list.sort((left, right) => {
      if (left.dueAt !== null && right.dueAt !== null)
        return left.dueAt - right.dueAt
      if (left.dueAt !== null) return -1
      if (right.dueAt !== null) return 1
      return right.note.updatedAt - left.note.updatedAt
    })
  }, [notes])

  const folders = useMemo(
    () =>
      [...new Set(open.map((task) => task.note.folder).filter(Boolean))].sort(
        (left, right) => left.localeCompare(right, 'tr'),
      ),
    [open],
  )

  const tags = useMemo(() => {
    const counts = new Map<string, number>()
    for (const task of open)
      for (const name of task.note.tags)
        counts.set(name, (counts.get(name) ?? 0) + 1)
    return [...counts.entries()].sort(
      (left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'tr'),
    )
  }, [open])

  const matches = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr')
    return open.filter(({ note, text, dueAt }) => {
      if (period === 'today' && (dueAt === null || dueAt < today || dueAt >= today + DAY))
        return false
      if (period === 'overdue' && (dueAt === null || dueAt >= today)) return false
      if (period === 'none' && dueAt !== null) return false
      if (folder && note.folder !== folder) return false
      if (tag && !note.tags.includes(tag)) return false
      if (!needle) return true
      return (
        text.toLocaleLowerCase('tr').includes(needle) ||
        note.title.toLocaleLowerCase('tr').includes(needle) ||
        note.tags.some((name) => name.toLocaleLowerCase('tr').includes(needle))
      )
    })
  }, [open, folder, tag, period, query, today])

  const groups = useMemo(() => {
    const map = new Map<string, typeof matches>()
    for (const task of matches) {
      const label = task.note.folder || ''
      const bucket = map.get(label)
      if (bucket) bucket.push(task)
      else map.set(label, [task])
    }
    return [...map.entries()].sort(([left], [right]) => {
      if (!left) return 1
      if (!right) return -1
      return left.localeCompare(right, 'tr')
    })
  }, [matches])

  const dueToday = useMemo(
    () =>
      open.filter(
        (task) => task.dueAt !== null && task.dueAt < today + DAY,
      ),
    [open, today],
  )

  /** One notification per day, only after the user enabled the reminder. */
  useEffect(() => {
    if (!remind || typeof Notification === 'undefined') return
    if (Notification.permission !== 'granted') return
    if (dueToday.length === 0) return
    const day = new Date().toISOString().slice(0, 10)
    try {
      if (window.localStorage.getItem(REMIND_DAY) === day) return
      window.localStorage.setItem(REMIND_DAY, day)
    } catch {
      return
    }
    new Notification('Jarvis · bugünün görevleri', {
      body: `${dueToday.length} görev: ${dueToday
        .slice(0, 3)
        .map((task) => task.text)
        .join(' · ')}`,
    })
  }, [remind, dueToday])

  const toggleRemind = async () => {
    if (remind) {
      setRemind(false)
      try {
        window.localStorage.setItem(REMIND_KEY, '0')
      } catch {
        // The toggle still works for this session.
      }
      return
    }
    if (typeof Notification === 'undefined') {
      setNotice('Bu tarayıcı bildirim desteklemiyor.')
      return
    }
    let permission = Notification.permission
    if (permission === 'default')
      permission = await Notification.requestPermission()
    if (permission !== 'granted') {
      setNotice('Bildirim izni verilmedi.')
      return
    }
    setRemind(true)
    setNotice('Görevler paneli açıkken bugünün görevleri bildirilecek.')
    try {
      window.localStorage.setItem(REMIND_KEY, '1')
      window.localStorage.removeItem(REMIND_DAY)
    } catch {
      // The toggle still works for this session.
    }
  }

  return (
    <div className="task-board">
      <CalendarFeed />
      <div className="task-board__filters">
        <select
          className="sort"
          value={folder}
          aria-label="Görevleri deftere göre süz"
          onChange={(event) => setFolder(event.target.value)}
        >
          <option value="">Tüm defterler</option>
          {folders.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <select
          className="sort"
          value={tag}
          aria-label="Görevleri etikete göre süz"
          onChange={(event) => setTag(event.target.value)}
        >
          <option value="">Tüm etiketler</option>
          {tags.map(([name, count]) => (
            <option key={name} value={name}>
              #{name} ({count})
            </option>
          ))}
        </select>
        <select
          className="sort"
          value={period}
          aria-label="Görevleri tarihe göre süz"
          onChange={(event) => setPeriod(event.target.value as Period)}
        >
          <option value="all">Tüm tarihler</option>
          <option value="today">Bugün</option>
          <option value="overdue">Gecikmiş</option>
          <option value="none">Tarihsiz</option>
        </select>
      </div>

      <div className="task-board__remind">
        <button
          type="button"
          className={remind ? 'ghost ghost--on' : 'ghost'}
          onClick={() => void toggleRemind()}
          aria-pressed={remind}
        >
          {remind ? '🔔 Bugünün özeti açık' : '🔔 Bugünün özeti'}
        </button>
        {notice && <span>{notice}</span>}
      </div>

      {open.length === 0 && (
        <p className="note-list__empty">
          Açık görev yok. Bir nota <code>- [ ] görev</code> yazdığında ya da
          editördeki görev kutusunu kullandığında burada görünür. Sonuna{' '}
          <code>@2026-11-20</code> ekleyerek tarih verebilirsin; tarihli
          görevler telefon takvimine abone edilir.
        </p>
      )}
      {open.length > 0 && matches.length === 0 && (
        <p className="note-list__empty">Bu süzgeçle eşleşen açık görev yok.</p>
      )}

      {groups.map(([label, items]) => (
        <section className="task-group" key={label || 'none'}>
          <h3 className="note-group__title">
            {label || 'Defter yok'}
            <em>{items.length}</em>
          </h3>
          <ul className="task-list">
            {items.map(({ note, index, text, dueAt }) => (
              <li className="task-item" key={`${note.id}:${index}`}>
                <button
                  type="button"
                  className="task-item__box"
                  role="checkbox"
                  aria-checked={false}
                  aria-label={`“${text}” görevini tamamla`}
                  onClick={() => onComplete(note, index)}
                />
                <div className="task-item__body">
                  <p className="task-item__text">{text}</p>
                  <div className="task-item__meta">
                    <button
                      type="button"
                      className="task-item__note"
                      onClick={() => onOpen(note.id)}
                    >
                      {note.title.trim() || 'Başlıksız not'}
                    </button>
                    {note.tags.map((name) => (
                      <button
                        key={name}
                        type="button"
                        className="task-item__tag"
                        onClick={() => setTag(name)}
                      >
                        #{name}
                      </button>
                    ))}
                    {dueAt !== null && (
                      <span
                        className={
                          dueAt < today
                            ? 'task-item__due task-item__due--late'
                            : dueAt < today + DAY
                              ? 'task-item__due task-item__due--today'
                              : 'task-item__due'
                        }
                      >
                        {dayLabel(dueAt, today)}
                      </span>
                    )}
                    <input
                      type="date"
                      className="task-item__date"
                      value={dueAt === null ? '' : isoDay(dueAt)}
                      aria-label={`“${text}” görevine tarih ver`}
                      onChange={(event) =>
                        onDue(note, index, event.target.value || null)
                      }
                    />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
