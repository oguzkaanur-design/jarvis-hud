/**
 * Widget registry
 * ---------------------------------------------------------------------------
 * One catalog for the cockpit: id, title, hint, glyph and the component that
 * renders the card. `HudHome` only walks `enabled` ids and asks the registry
 * for a node, so a new card is added here and nowhere else.
 */
import { memo } from 'react'
import type { ReactNode } from 'react'
import type { Note } from '../../../shared/types'
import type { SyncStatus } from '../../useNotes'
import type { City } from '../../cities'
import type { useWeather } from '../../weather'
import {
  AiChatWidget,
  FeedWidget,
  HomeWidget,
  MarketsWidget,
  SystemPulseWidget,
} from '../HudWidgets'
import {
  ExitChecklistWidget,
  FoldersWidget,
  HudClock,
  MiniCalendarWidget,
  MissionWidget,
  QuickTasksWidget,
  SystemStatusWidget,
  TodayWidget,
  TimerWidget,
  WorldClocksWidget,
} from './components'
import type { WidgetId } from './layout'
import { WIDGET_IDS } from './layout'

type WeatherData = ReturnType<typeof useWeather>['data']

/** Everything a card may need; the shell owns the data, the card renders it. */
export type WidgetContext = {
  city: City
  weather: WeatherData
  notebooks: [string, number][]
  total: number
  counts: Record<string, number>
  status: SyncStatus
  pending: number
  taskNotes: Note[]
  onLibrary: () => void
  onSearch: () => void
  onOpenCalendar: () => void
  onOpenTask: (noteId: string) => void
  onOpenTasks: () => void
  onOpenTimer: () => void
  onToggleTask: (noteId: string, index: number) => void
  onAddTask: (text: string) => void
  exitDay?: string
  onExitDay: (day: string) => void
  onExitBody: (body: string) => void
}

export type WidgetDefinition = {
  id: WidgetId
  title: string
  hint: string
  /** Single-character mark shown in the picker, in the HUD's line style. */
  glyph: string
  render: (context: WidgetContext) => ReactNode
}

/**
 * The board re-renders on a drag, a size toggle or a weather refresh. These
 * memoised views keep every untouched card out of that work: a widget renders
 * again only when its own props changed.
 */
const MemoAi = memo(AiChatWidget)
const MemoMarkets = memo(MarketsWidget)
const MemoSystem = memo(SystemPulseWidget)
const MemoFeed = memo(FeedWidget)
const MemoHome = memo(HomeWidget)
const MemoFolders = memo(FoldersWidget)
const MemoMission = memo(MissionWidget)
const MemoCalendar = memo(MiniCalendarWidget)
const MemoToday = memo(TodayWidget)
const MemoExit = memo(ExitChecklistWidget)
const MemoTasks = memo(QuickTasksWidget)
const MemoStatus = memo(SystemStatusWidget)
const MemoClocks = memo(WorldClocksWidget)
const MemoTimer = memo(TimerWidget)

export const WIDGETS: WidgetDefinition[] = [
  {
    id: 'ai',
    title: 'Jarvis AI',
    hint: 'Hava, takvim ve notlar hakkında sohbet',
    glyph: '✦',
    render: ({ city, weather }) => (
      <MemoAi city={city} weather={weather} />
    ),
  },
  {
    id: 'markets',
    title: 'Piyasalar',
    hint: 'Döviz, BTC ve ETH fiyatları',
    glyph: '◈',
    render: () => <MemoMarkets />,
  },
  {
    id: 'system',
    title: 'Sistem & pil',
    hint: 'CPU, RAM, disk ve pil durumu',
    glyph: '▣',
    render: () => <MemoSystem />,
  },
  {
    id: 'feed',
    title: 'Haber akışı',
    hint: 'RSS blogları ve haber siteleri',
    glyph: '≋',
    render: () => <MemoFeed />,
  },
  {
    id: 'home',
    title: 'Akıllı ev',
    hint: 'Tapo veya Home Assistant ışıkları',
    glyph: '⌂',
    render: () => <MemoHome />,
  },
  {
    id: 'pomodoro',
    title: 'Zamanlayıcı',
    hint: 'Pomodoro ve geri sayım',
    glyph: '◔',
    render: () => <MemoTimer />,
  },
  {
    id: 'folders',
    title: 'Defterler',
    hint: 'Not defteri dağılımı',
    glyph: '▤',
    render: ({ notebooks, total, onLibrary }) => (
      <MemoFolders notebooks={notebooks} total={total} onLibrary={onLibrary} />
    ),
  },
  {
    id: 'mission',
    title: 'Görev özeti',
    hint: 'Açık görev ve arşiv sayıları',
    glyph: '✓',
    render: ({ counts, onSearch, onLibrary }) => (
      <MemoMission counts={counts} onSearch={onSearch} onLibrary={onLibrary} />
    ),
  },
  {
    id: 'calendar',
    title: 'Takvim',
    hint: 'Ay görünümü',
    glyph: '▦',
    render: ({ city, onOpenCalendar }) => (
      <MemoCalendar city={city} onOpen={onOpenCalendar} />
    ),
  },
  {
    id: 'agenda',
    title: 'Bugün',
    hint: 'Görev, ajanda ve zamanlayıcıda öncelikler',
    glyph: '☀',
    render: ({
      city,
      taskNotes,
      onOpenTask,
      onOpenTasks,
      onOpenCalendar,
      onOpenTimer,
    }) => (
      <MemoToday
        city={city}
        notes={taskNotes}
        onOpenTask={onOpenTask}
        onOpenTasks={onOpenTasks}
        onOpenCalendar={onOpenCalendar}
        onOpenTimer={onOpenTimer}
      />
    ),
  },
  {
    id: 'exit',
    title: 'Evden çıkış',
    hint: 'Kendi çıkış listen; gün değişince işaretler sıfırlanır',
    glyph: '⚑',
    render: ({
      city,
      taskNotes,
      exitDay,
      onExitDay,
      onExitBody,
      onToggleTask,
      onOpenTask,
    }) => (
      <MemoExit
        city={city}
        notes={taskNotes}
        exitDay={exitDay}
        onExitDay={onExitDay}
        onUpdate={onExitBody}
        onToggle={onToggleTask}
        onOpen={onOpenTask}
      />
    ),
  },
  {
    id: 'tasks',
    title: 'Hızlı görevler',
    hint: 'Notlardaki görevler',
    glyph: '☑',
    render: ({ taskNotes, onToggleTask, onAddTask }) => (
      <MemoTasks
        notes={taskNotes}
        onToggle={onToggleTask}
        onAdd={onAddTask}
      />
    ),
  },
  {
    id: 'status',
    title: 'Bağlantı durumu',
    hint: 'Supabase, hava ve eşitleme',
    glyph: '◉',
    render: ({ status, pending, weather }) => (
      <MemoStatus
        status={status}
        pending={pending}
        weatherLive={Boolean(weather)}
      />
    ),
  },
  {
    id: 'clocks',
    title: 'Dünya saatleri',
    hint: 'Üç şehirde yerel saat',
    glyph: '◷',
    render: ({ city }) => <MemoClocks city={city} />,
  },
]

export const WIDGET_BY_ID = Object.fromEntries(
  WIDGETS.map((widget) => [widget.id, widget]),
) as Record<WidgetId, WidgetDefinition>

/** Picker rows: the catalog without the render closures. */
export const WIDGET_CATALOG = WIDGETS.map(({ id, title, hint, glyph }) => ({
  id,
  title,
  hint,
  glyph,
}))

/**
 * Everything the registry names must exist, in the same order as the ids, so a
 * new id cannot be added to the layout model without a card behind it.
 */
for (const id of WIDGET_IDS) {
  if (!WIDGET_BY_ID[id]) {
    throw new Error(`Widget registry is missing the "${id}" card`)
  }
}
