import { expect, test } from 'bun:test'
import type { BlockChange, SavedBlock } from '../src/shared/types'
import { frameMarkdownSlice } from '../src/client/blockSnippetText'
import {
  blockName,
  blockNoteParts,
  firstUploadChanges,
  makeBlock,
  mergeBlocks,
  readBlocks,
  readPendingBlocks,
  writeBlocks,
  writePendingBlocks,
} from '../src/client/blocks'

function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  } as unknown as Storage
}

test('a block is named after its first meaningful line', () => {
  expect(blockName('\n\n## Toplantı kararları\n- bütçe\n')).toBe(
    'Toplantı kararları',
  )
  expect(blockName('- [ ] Sunumu bitir\n- [ ] Gönder')).toBe('Sunumu bitir')
  expect(blockName('> **Alıntı** metni')).toBe('Alıntı metni')
  expect(blockName('   ')).toStartWith('Blok · ')
})

test('a structured block keeps its first line when reopened', () => {
  const tasks = blockNoteParts('- [ ] Sunumu bitir\n- [ ] Gönder')
  expect(tasks.title).toBe('Sunumu bitir')
  expect(tasks.body).toBe('- [ ] Sunumu bitir\n- [ ] Gönder')

  const heading = blockNoteParts('## Gündem\n\n- Bütçe')
  expect(heading.title).toBe('Gündem')
  expect(heading.body).toBe('- Bütçe')
})

test('a Markdown selection keeps its heading, list and task markers', () => {
  expect(frameMarkdownSlice('Toplantı notları', { heading: 2 })).toBe(
    '## Toplantı notları',
  )
  expect(
    frameMarkdownSlice('Sunumu bitir\n- [ ] Gönder', {
      list: {
        ordered: false,
        index: 1,
        task: true,
        checked: false,
        depth: 0,
      },
    }),
  ).toBe('- [ ] Sunumu bitir\n- [ ] Gönder')
  expect(
    frameMarkdownSlice('Alt madde', {
      list: {
        ordered: true,
        index: 2,
        task: false,
        checked: false,
        depth: 1,
      },
    }),
  ).toBe('  2. Alt madde')
  expect(
    frameMarkdownSlice('- zaten işaretli', {
      list: {
        ordered: false,
        index: 1,
        task: false,
        checked: false,
        depth: 0,
      },
    }),
  ).toBe('- zaten işaretli')
  expect(frameMarkdownSlice('Alıntı', { quote: 1, heading: 2 })).toBe(
    '> ## Alıntı',
  )
  expect(frameMarkdownSlice('Satır\n- ', {})).toBe('Satır')
})

test('the local block cache stays per account and upgrades old entries', () => {
  const storage = memoryStorage()
  const block = makeBlock('## Gündem\n\n- Bütçe', 1_700_000_000_000)!
  expect(block.name).toBe('Gündem')
  writeBlocks('alice', [block], storage)
  expect(readBlocks('alice', storage)).toEqual([block])
  expect(readBlocks('bob', storage)).toHaveLength(0)

  // Entries saved before account sync have no updatedAt; createdAt fills it.
  storage.setItem(
    'murekkep.blocks.v1.alice',
    JSON.stringify([
      {
        id: 'block-legacy-01',
        name: 'Eski blok',
        text: 'Eski blok metni',
        createdAt: 1_600_000_000_000,
      },
    ]),
  )
  expect(readBlocks('alice', storage)[0]?.updatedAt).toBe(1_600_000_000_000)
})

test('the first upload sends an offline block only once', () => {
  const queued = makeBlock('Çevrimdışı eklenen blok', 50)!
  const localOnly = makeBlock('Yerel eski blok', 40)!
  const remote: SavedBlock[] = [
    {
      id: 'block-server-01',
      name: 'Sunucu bloğu',
      text: 'Zaten sunucuda',
      createdAt: 1,
      updatedAt: 1,
    },
  ]
  const changes = firstUploadChanges(
    remote,
    [queued, localOnly],
    { [queued.id]: { ...queued, deleted: false } },
  )
  expect(changes.map((change) => change.id).sort()).toEqual(
    [queued.id, localOnly.id].sort(),
  )
  expect(changes.filter((change) => change.id === queued.id)).toHaveLength(1)
})

test('pending edits and deletions overlay the server list', () => {
  const server: SavedBlock[] = [
    {
      id: 'block-server-01',
      name: 'Sunucu',
      text: 'Sunucudaki blok',
      createdAt: 1,
      updatedAt: 10,
    },
    {
      id: 'block-server-02',
      name: 'Silinecek',
      text: 'Silinecek blok',
      createdAt: 2,
      updatedAt: 20,
    },
  ]
  const pending: Record<string, BlockChange> = {
    'block-server-02': { ...server[1]!, deleted: true, updatedAt: 30 },
    'block-local-01': {
      id: 'block-local-01',
      name: 'Yerel',
      text: 'Henüz gönderilmedi',
      createdAt: 40,
      updatedAt: 40,
      deleted: false,
    },
  }
  const merged = mergeBlocks(server, pending)
  expect(merged.map((block) => block.id)).toEqual([
    'block-local-01',
    'block-server-01',
  ])

  const storage = memoryStorage()
  writePendingBlocks('alice', pending, storage)
  expect(readPendingBlocks('alice', storage)['block-local-01']?.text).toBe(
    'Henüz gönderilmedi',
  )
})

test('the shared block library keeps only the newest thirty entries', () => {
  const blocks: SavedBlock[] = Array.from({ length: 31 }, (_, index) => ({
    id: `block-limit-${String(index).padStart(4, '0')}`,
    name: `Blok ${index}`,
    text: `Blok ${index}`,
    createdAt: index,
    updatedAt: index,
  }))
  const merged = mergeBlocks(blocks, {})
  expect(merged).toHaveLength(30)
  expect(merged[0]?.text).toBe('Blok 30')
  expect(merged.some((block) => block.text === 'Blok 0')).toBe(false)
})
