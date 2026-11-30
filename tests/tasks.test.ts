import { describe, expect, test } from 'bun:test'
import type { Note } from '../src/shared/types'
import {
  appendTask,
  countOpenTasks,
  noteTasks,
  removeTaskAt,
  setTaskDue,
  taskLabel,
  toggleTaskAt,
  uncheckAllTasks,
  updateTaskText,
} from '../src/client/taskList'

const noteWith = (body: string): Note =>
  ({ body, title: 'Test', folder: '', tags: [] }) as unknown as Note

describe('checklist tasks', () => {
  test('toggling flips only the chosen line and keeps its indentation', () => {
    const body = '- [ ] bir\n  - [x] iki\n- [ ] üç'
    expect(toggleTaskAt(body, 0)).toBe('- [x] bir\n  - [x] iki\n- [ ] üç')
    expect(toggleTaskAt(body, 1)).toBe('- [ ] bir\n  - [ ] iki\n- [ ] üç')
    expect(toggleTaskAt(body, 2)).toBe('- [ ] bir\n  - [x] iki\n- [x] üç')
    expect(toggleTaskAt(body, 9)).toBe(body)
  })

  test('plain bullets and prose are left alone', () => {
    const body = '- normal madde\nMetin [ ] içinde\n- [ ] gerçek'
    expect(toggleTaskAt(body, 0)).toBe('- normal madde\nMetin [ ] içinde\n- [x] gerçek')
  })

  test('due dates are parsed and hidden from the task text', () => {
    const note = noteWith(
      '- [ ] fatura öde @2026-11-20\n- [x] eski iş @20.11.2026\n- [ ] tarihsiz',
    )
    const tasks = noteTasks(note)
    expect(tasks.map((task) => task.text)).toEqual([
      'fatura öde',
      'eski iş',
      'tarihsiz',
    ])
    expect(tasks[0]?.dueAt).toBe(new Date(2026, 10, 20).getTime())
    expect(tasks[1]?.dueAt).toBe(new Date(2026, 10, 20).getTime())
    expect(tasks[2]?.dueAt).toBeNull()
  })

  test('setting and clearing a due date keeps the checkbox and indent', () => {
    const body = '- [ ] fatura öde @2026-11-20\n  - [x] bitti'
    expect(setTaskDue(body, 0, '2026-12-01')).toBe(
      '- [ ] fatura öde @2026-12-01\n  - [x] bitti',
    )
    expect(setTaskDue(body, 0, null)).toBe('- [ ] fatura öde\n  - [x] bitti')
  })

  test('tasks are indexed, flagged and stripped of inline styling', () => {
    const note = noteWith('- [x] **bitti**\n- normal\n- [ ] {color:#ff0000}alınacak{/color}')
    expect(noteTasks(note)).toEqual([
      { index: 0, done: true, text: 'bitti', dueAt: null },
      { index: 1, done: false, text: 'alınacak', dueAt: null },
    ])
    expect(taskLabel('[[Not]] ve [bağlantı](https://x.y) `kod`')).toBe(
      'Not ve bağlantı kod',
    )
  })

  test('empty placeholders are not counted as open tasks', () => {
    const note = noteWith('- [ ] \n- [ ] dolu\n- [x] bitmiş')
    expect(countOpenTasks(note)).toBe(1)
  })

  test('a custom checklist can add, rename, remove and reset its items', () => {
    const body = '- [x] anahtar\n  - [ ] cüzdan\nAra not'
    expect(appendTask(body, ' telefon\nşarj ')).toBe(
      '- [x] anahtar\n  - [ ] cüzdan\nAra not\n- [ ] telefon şarj',
    )
    expect(updateTaskText(body, 1, 'kart')).toBe(
      '- [x] anahtar\n  - [ ] kart\nAra not',
    )
    expect(removeTaskAt(body, 0)).toBe('  - [ ] cüzdan\nAra not')
    expect(uncheckAllTasks(body)).toBe('- [ ] anahtar\n  - [ ] cüzdan\nAra not')
    expect(appendTask('', '  anahtar  ')).toBe('- [ ] anahtar')
  })

  test('editing an item keeps its due suffix', () => {
    expect(updateTaskText('- [x] kira @2026-12-01', 0, 'aidat')).toBe(
      '- [x] aidat @2026-12-01',
    )
  })
})
