/* Поиск-палитра библиотеки (как в «Очевидно»): оверлей, клавиатура,
   подсветка совпадений, сниппет из текста материала.
   Открытие — кнопка-триггер на главной или ⌘K/Ctrl+K (слушатель в родителе). */
import { useEffect, useMemo, useRef, useState } from 'react'
import { CornerDownLeft, FileText, Link2, BookOpenText, Search, Star, X } from 'lucide-react'
import { TYPE_LABELS } from './typeLabels.js'

function KindIcon({ kind }) {
  if (kind === 'link') return <Link2 size={15} aria-hidden="true" />
  if (kind === 'pdf') return <FileText size={15} aria-hidden="true" />
  return <BookOpenText size={15} aria-hidden="true" />
}

function tokenize(q) {
  return String(q ?? '').toLowerCase().split(/\s+/).filter(Boolean)
}

/* -1 — не все токены нашлись; иначе вес: заголовок > предмет/тип > текст. */
function scoreMaterial(m, tokens) {
  const title = (m.title || '').toLowerCase()
  const subject = (m.subjectName || '').toLowerCase()
  const type = (TYPE_LABELS[m.type] || '').toLowerCase()
  const text = (m.searchText || '').toLowerCase()
  let score = 0
  for (const t of tokens) {
    const inTitle = title.includes(t)
    const inMeta = subject.includes(t) || type.includes(t)
    const inText = text.includes(t)
    if (!inTitle && !inMeta && !inText) return -1
    if (inTitle) score += 3
    if (inMeta) score += 2
    if (inText) score += 1
  }
  return score
}

function makeSnippet(m, tokens) {
  const text = m.searchText || ''
  if (!text) return ''
  const lower = text.toLowerCase()
  let pos = -1
  let tok = ''
  for (const t of tokens) {
    const i = lower.indexOf(t)
    if (i >= 0 && (pos < 0 || i < pos)) { pos = i; tok = t }
  }
  if (pos < 0) return ''
  const start = Math.max(0, pos - 55)
  const end = Math.min(text.length, pos + tok.length + 90)
  const slice = text.slice(start, end).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${slice}${end < text.length ? '…' : ''}`
}

/* Разбивка текста на части с подсветкой вхождений токенов (<mark>). */
function highlightParts(text, tokens) {
  const value = String(text ?? '')
  const lower = value.toLowerCase()
  const hits = []
  for (const t of tokens) {
    let i = 0
    while (i < lower.length) {
      const at = lower.indexOf(t, i)
      if (at < 0) break
      hits.push([at, at + t.length])
      i = at + t.length
    }
  }
  if (!hits.length) return [value]
  hits.sort((a, b) => a[0] - b[0])
  const merged = []
  for (const h of hits) {
    const last = merged[merged.length - 1]
    if (last && h[0] <= last[1]) last[1] = Math.max(last[1], h[1])
    else merged.push([...h])
  }
  const out = []
  let cur = 0
  for (const [a, b] of merged) {
    if (a > cur) out.push(value.slice(cur, a))
    out.push(<mark key={`${a}-${b}`} className="search-mark">{value.slice(a, b)}</mark>)
    cur = b
  }
  if (cur < value.length) out.push(value.slice(cur))
  return out
}

export default function SearchPalette({ items, favorites, onOpen, onClose }) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef(null)
  const listRef = useRef(null)

  const results = useMemo(() => {
    const tokens = tokenize(query)
    if (!tokens.length || !items) return []
    return items
      .map((m) => ({ m, score: scoreMaterial(m, tokens) }))
      .filter((r) => r.score >= 0)
      .sort((a, b) => b.score - a.score
        || String(a.m.title).localeCompare(String(b.m.title), 'ru'))
      .slice(0, 30)
      .map(({ m }) => ({ m, tokens, snippet: makeSnippet(m, tokens) }))
  }, [query, items])

  useEffect(() => {
    inputRef.current?.focus()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previousOverflow }
  }, [])

  useEffect(() => {
    if (active < 0 || active >= results.length) return
    listRef.current
      ?.querySelector(`[data-palette-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [active, results.length])

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
      if (!results.length) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActive((v) => (v + 1) % results.length)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActive((v) => (v - 1 + results.length) % results.length)
      } else if (event.key === 'Enter' && results[active]) {
        event.preventDefault()
        onOpen(results[active].m.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [results, active, onOpen, onClose])

  return (
    <div
      className="palette-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Поиск по материалам"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <div className="palette">
        <div className="palette-input-row">
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            className="palette-input"
            type="text"
            spellCheck={false}
            autoComplete="off"
            placeholder="Название, предмет или текст материала…"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(0) }}
            aria-label="Поисковый запрос"
          />
          <button
            type="button"
            className="palette-close"
            aria-label="Закрыть поиск"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
          <kbd>Esc</kbd>
        </div>
        <div className="palette-results" ref={listRef}>
          {!query.trim() && (
            <div className="palette-hint">
              <p>Поиск по названиям, предметам и тексту всех материалов библиотеки.</p>
              <p>Попробуйте: «коллоквиум», «интеграл» или название предмета.</p>
            </div>
          )}
          {query.trim() !== '' && results.length === 0 && (
            <div className="palette-empty">Ничего не найдено по запросу «{query.trim()}»</div>
          )}
          {results.map((result, index) => {
            const m = result.m
            const isFav = favorites?.has(m.id)
            return (
              <button
                key={m.id}
                type="button"
                data-palette-index={index}
                className={`palette-result${index === active ? ' is-active' : ''}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => onOpen(m.id)}
              >
                <span className="palette-result-icon"><KindIcon kind={m.kind} /></span>
                <span className="palette-result-body">
                  <span className="palette-result-title">{highlightParts(m.title, result.tokens)}</span>
                  <span className="palette-result-meta">
                    {[m.subjectName, TYPE_LABELS[m.type], isFav ? 'Избранное' : null].filter(Boolean).join(' · ')}
                    {isFav && <Star size={11} fill="currentColor" aria-hidden="true" style={{ marginLeft: 5, verticalAlign: -1 }} />}
                  </span>
                  {result.snippet && (
                    <span className="palette-result-snippet">{highlightParts(result.snippet, result.tokens)}</span>
                  )}
                </span>
                {index === active && <CornerDownLeft size={14} className="palette-result-enter" aria-hidden="true" />}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
