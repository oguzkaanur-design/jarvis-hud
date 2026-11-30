import { describe, expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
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
})
