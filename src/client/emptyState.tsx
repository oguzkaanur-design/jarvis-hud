/**
 * What an empty note list says depends on why it is empty. Pinned, tag and
 * folder filters are not an empty library, so they must not tell someone to
 * write their first note.
 */
type EmptyKind =
  | 'query'
  | 'all'
  | 'pinned'
  | 'tag'
  | 'folder'
  | 'trash'
  | 'archive'

type EmptyAction = 'clear' | 'new' | 'all' | null

const COPY: Record<EmptyKind, { title: string; hint: string }> = {
  query: {
    title: 'Aramanla eşleşen not yok.',
    hint: 'Başka bir kelime dene; arama başlığa, metne ve etiketlere bakar.',
  },
  all: {
    title: 'Burada henüz not yok.',
    hint: 'İlk satır yeterli: not yarım saniye içinde kaydedilir.',
  },
  pinned: {
    title: 'Sabitlenen not yok.',
    hint: 'Bir notu sabitlediğinde burada, listenin üstünde durur.',
  },
  tag: {
    title: 'Bu etikette not yok.',
    hint: 'Etiketi bir nota eklediğinde burada listelenir.',
  },
  folder: {
    title: 'Bu defter boş.',
    hint: 'Deftere bir not eklediğinde burada listelenir.',
  },
  trash: {
    title: 'Çöp kutusu boş.',
    hint: 'Sildiğin notlar 30 gün burada durur, sonra kendiliğinden silinir.',
  },
  archive: {
    title: 'Arşiv boş.',
    hint: 'Arşivlediğin notlar burada toplanır; hiçbiri silinmez.',
  },
}

const ACTION: Record<EmptyKind, EmptyAction> = {
  query: 'clear',
  all: 'new',
  pinned: 'all',
  tag: 'all',
  folder: 'all',
  trash: null,
  archive: null,
}

const ACTION_LABEL: Record<Exclude<EmptyAction, null>, string> = {
  clear: 'Aramayı temizle',
  new: 'Yeni not',
  all: 'Tüm notlara git',
}

function emptyKindFor(filter: string, query: string): EmptyKind {
  if (query.trim()) return 'query'
  if (filter === 'pinned' || filter === 'trash' || filter === 'archive') {
    return filter
  }
  if (filter.startsWith('tag:')) return 'tag'
  if (filter.startsWith('folder:')) return 'folder'
  return 'all'
}

export function NoteListEmpty({
  filter,
  query,
  onClearQuery,
  onNewNote,
  onShowAll,
}: {
  filter: string
  query: string
  onClearQuery: () => void
  onNewNote: () => void
  onShowAll: () => void
}) {
  const kind = emptyKindFor(filter, query)
  const copy = COPY[kind]
  const action = ACTION[kind]
  const run =
    action === 'clear'
      ? onClearQuery
      : action === 'new'
        ? onNewNote
        : action === 'all'
          ? onShowAll
          : undefined

  return (
    <div className="list-empty">
      <div role="status">
        <p className="list-empty__title">{copy.title}</p>
        <p className="list-empty__hint">{copy.hint}</p>
      </div>
      {action && run && (
        <button type="button" className="list-empty__action" onClick={run}>
          {ACTION_LABEL[action]}
        </button>
      )}
    </div>
  )
}
