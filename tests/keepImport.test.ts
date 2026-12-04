import { describe, expect, test } from 'bun:test'
import { gzipSync, strToU8, zipSync } from 'fflate'
import { parseKeepArchive } from '../src/client/keepImport'

describe('Google Keep import', () => {
  test('reads lists, labels, flags, dates and attachments', () => {
    const zip = zipSync({
      'Takeout/Keep/Alışveriş.json': strToU8(
        JSON.stringify({
          title: 'Alışveriş',
          listContent: [
            { text: 'ekmek', isChecked: false },
            { text: 'süt', isChecked: true },
          ],
          labels: [{ name: 'ev' }, { name: 'hafta sonu' }],
          isPinned: true,
          isArchived: true,
          color: 'BLUE',
          createdTimestampUsec: 1_700_000_000_000_000,
          userEditedTimestampUsec: 1_700_000_100_000_000,
          attachments: [
            {
              filePath: 'Takeout/Keep/resim.png',
              mimetype: 'image/png',
            },
          ],
        }),
      ),
      'Takeout/Keep/resim.png': new Uint8Array([1, 2, 3]),
    })

    const archive = parseKeepArchive(zip)
    expect(archive.notes).toHaveLength(1)
    const note = archive.notes[0]!
    expect(note.title).toBe('Alışveriş')
    expect(note.body).toBe('- [ ] ekmek\n\n- [x] süt')
    expect(note.tags).toEqual(['ev', 'hafta sonu'])
    expect(note.pinned).toBe(true)
    expect(note.archived).toBe(true)
    expect(note.trashed).toBe(false)
    expect(note.color).toBe('sky')
    expect(note.createdAt).toBe(1_700_000_000_000)
    expect(note.updatedAt).toBe(1_700_000_100_000)
    expect(note.attachments[0]?.name).toBe('resim.png')
    expect(note.attachments[0]?.file.size).toBe(3)
  })

  test('falls back to the HTML copy when the JSON is absent', () => {
    const zip = zipSync({
      'Takeout/Keep/Eski not.html': strToU8(
        '<html><body><div class="title">Eski not</div><div class="content">satır bir<br>satır iki</div></body></html>',
      ),
    })

    const archive = parseKeepArchive(zip)
    expect(archive.notes).toHaveLength(1)
    expect(archive.notes[0]?.title).toBe('Eski not')
    expect(archive.notes[0]?.body).toContain('satır bir')
  })

  test('text notes keep their paragraphs and title', () => {
    const zip = zipSync({
      'Takeout/Keep/Fikir.json': strToU8(
        JSON.stringify({
          title: '',
          textContent: 'İlk satır\n\nİkinci paragraf',
          isTrashed: true,
        }),
      ),
    })

    const note = parseKeepArchive(zip).notes[0]!
    expect(note.title).toBe('İlk satır')
    expect(note.body).toBe('İlk satır\n\nİkinci paragraf')
    expect(note.trashed).toBe(true)
  })

  test('reads a .tgz export', () => {
    const tar = concat(
      tarEntry(
        'Takeout/Keep/Tgz not.json',
        strToU8(
          JSON.stringify({
            title: 'Tgz not',
            textContent: 'sıkıştırılmış',
            createdTimestampUsec: 1_700_000_000_000_000,
          }),
        ),
      ),
      new Uint8Array(1024),
    )

    const notes = parseKeepArchive(gzipSync(tar)).notes
    expect(notes).toHaveLength(1)
    expect(notes[0]?.title).toBe('Tgz not')
    expect(notes[0]?.body).toBe('sıkıştırılmış')
  })

  test('reports progress and still finds attachments in a multi-note archive', () => {
    const entries: Record<string, Uint8Array> = {}
    for (let index = 0; index < 4; index += 1) {
      entries[`Takeout/Keep/Not ${index}.json`] = strToU8(
        JSON.stringify({
          title: `Not ${index}`,
          textContent: 'gövde',
          createdTimestampUsec: 1_700_000_000_000_000 + index,
          attachments: [
            { filePath: `Takeout/Keep/foto-${index}.png`, mimetype: 'image/png' },
          ],
        }),
      )
      entries[`Takeout/Keep/foto-${index}.png`] = new Uint8Array([index, 1, 2])
    }

    const stages: string[] = []
    const archive = parseKeepArchive(zipSync(entries), (state) => {
      stages.push(`${state.stage}:${state.done}/${state.total}`)
    })

    expect(archive.notes).toHaveLength(4)
    expect(archive.notes.every((note) => note.attachments.length === 1)).toBe(true)
    expect(stages.some((stage) => stage.startsWith('notes:'))).toBe(true)
    expect(stages.some((stage) => stage.startsWith('files:'))).toBe(true)
  })

  test('skips an attachment above the upload limit instead of failing', () => {
    const zip = zipSync(
      {
        'Takeout/Keep/Buyuk.json': strToU8(
          JSON.stringify({
            title: 'Büyük ek',
            textContent: 'gövde',
            attachments: [
              { filePath: 'Takeout/Keep/kocaman.png', mimetype: 'image/png' },
            ],
          }),
        ),
        'Takeout/Keep/kocaman.png': new Uint8Array(10 * 1024 * 1024 + 1),
      },
      { level: 0 },
    )

    const archive = parseKeepArchive(zip)
    expect(archive.notes[0]?.attachments).toHaveLength(0)
    expect(archive.skippedFiles).toBe(1)
  })

  test('explains that a file which is not an archive cannot be imported', () => {
    expect(() => parseKeepArchive(strToU8('<html>merhaba</html>'))).toThrow(
      /zip\/tgz/,
    )
  })
})

const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

/** One plain tar entry, enough for the archive reader under test. */
const tarEntry = (name: string, data: Uint8Array): Uint8Array => {
  const encoder = new TextEncoder()
  const header = new Uint8Array(512)
  header.set(encoder.encode(name), 0)
  header.set(encoder.encode('0000644\0'), 100)
  header.set(encoder.encode('0000000\0'), 108)
  header.set(encoder.encode('0000000\0'), 116)
  header.set(
    encoder.encode(`${data.length.toString(8).padStart(11, '0')}\0`),
    124,
  )
  header.set(encoder.encode('00000000000\0'), 136)
  header.set(encoder.encode('        '), 148)
  header.set(encoder.encode('0'), 156)
  header.set(encoder.encode('ustar\0'), 257)
  header.set(encoder.encode('00'), 263)
  let sum = 0
  for (const byte of header) sum += byte
  header.set(encoder.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148)
  const body = new Uint8Array(Math.ceil(data.length / 512) * 512)
  body.set(data)
  return concat(header, body)
}
