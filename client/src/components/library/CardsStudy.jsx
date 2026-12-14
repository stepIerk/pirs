/* eslint-disable react-refresh/only-export-components -- computeStreak нужен странице тренировки */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft, Flame, RotateCcw, Shuffle, Ticket, Zap } from 'lucide-react'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { buildTicket, groupCardsByTopic, shuffledOrder } from './cards.js'
import FlashcardDeck from './FlashcardDeck.jsx'
import { useAuth } from '../../context/AuthContext'
import {
  CARD_STATUS_FORGOT, CARD_STATUS_LEARNED,
  fetchActivityDays, fetchCardProgress, recordActivityDay, setCardStatus, studyDayKey,
} from '../../firebase/data'

function cardsWord(count) {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return 'карточка'
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'карточки'
  return 'карточек'
}

function dayWord(count) {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return 'день'
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'дня'
  return 'дней'
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  )
}

function identityOrder(length) {
  return Array.from({ length }, (_, index) => index)
}

function topicLabel(name, index) {
  if (/^\d+\./.test(name)) return name
  return `${index + 1}. ${name}`
}

function shuffledIndices(indices) {
  return shuffledOrder(indices.length).map((index) => indices[index])
}

function addDaysKey(key, delta) {
  const [y, m, d] = key.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  date.setDate(date.getDate() + delta)
  return studyDayKey(date)
}

export function computeStreak(days, now = new Date()) {
  const set = new Set(days ?? [])
  const today = studyDayKey(now)
  const practicedToday = set.has(today)
  let cursor = null
  if (practicedToday) cursor = today
  else if (set.has(addDaysKey(today, -1))) cursor = addDaysKey(today, -1)
  if (!cursor) return { streak: 0, practicedToday: false }
  let streak = 0
  while (set.has(cursor)) {
    streak += 1
    cursor = addDaysKey(cursor, -1)
  }
  return { streak, practicedToday }
}

// Лента номеров карточек режима «Весь материал»: точка — статус карточки.
function CardIndexStrip({ cards, statuses, currentCardIndex, onSelect }) {
  const stripRef = useRef(null)
  const itemRefs = useRef(new Map())
  const scrolledRef = useRef(false)

  useEffect(() => {
    const strip = stripRef.current
    const item = itemRefs.current.get(currentCardIndex)
    if (!strip || !item) return
    const left = Math.max(0, item.offsetLeft - strip.clientWidth / 2 + item.clientWidth / 2)
    if (!scrolledRef.current) {
      scrolledRef.current = true
      strip.scrollLeft = left
      return
    }
    strip.scrollTo({ left, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }, [currentCardIndex])

  return (
    <div className="cards-index">
      <div className="cards-index-head">
        <span className="cards-index-title">Номера карточек</span>
        <span className="cards-index-legend" aria-hidden="true">
          <span className="cards-index-legend-item">
            <span className="cards-index-dot is-learned" />
            Выучено
          </span>
          <span className="cards-index-legend-item">
            <span className="cards-index-dot is-forgot" />
            Забыто
          </span>
        </span>
      </div>
      <div className="cards-index-strip" ref={stripRef} role="group" aria-label="Карточки по номерам">
        {cards.map((item, cardIndex) => {
          const status = statuses[item.id] ?? null
          const isCurrent = cardIndex === currentCardIndex
          const statusLabel =
            status === CARD_STATUS_LEARNED
              ? 'выучено'
              : status === CARD_STATUS_FORGOT
                ? 'забыто'
                : 'не отмечено'
          return (
            <button
              key={item.id}
              ref={(element) => {
                if (element) itemRefs.current.set(cardIndex, element)
                else itemRefs.current.delete(cardIndex)
              }}
              type="button"
              className={`cards-index-item${status === CARD_STATUS_LEARNED ? ' is-learned' : status === CARD_STATUS_FORGOT ? ' is-forgot' : ''}${isCurrent ? ' is-current' : ''}`}
              onClick={() => onSelect(cardIndex)}
              aria-current={isCurrent ? 'true' : undefined}
              aria-label={`Карточка ${cardIndex + 1} — ${statusLabel}${isCurrent ? ', текущая' : ''}`}
              title={
                item.topic
                  ? `${cardIndex + 1}. ${item.topic} — ${statusLabel}`
                  : `Карточка ${cardIndex + 1} — ${statusLabel}`
              }
            >
              <span className={`cards-index-dot${status ? ` is-${status}` : ''}`} aria-hidden="true" />
              <span className="cards-index-number">{cardIndex + 1}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

// Ежедневная подборка по одному материалу: сначала забытые, затем новые,
// при нехватке — уже выученные для повторения.
function dailyDeckIndices(cards, countValue, statusMap) {
  const total = cards.length
  if (total === 0) return []
  const parsed = Number.parseInt(countValue, 10)
  const size = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), total) : Math.min(10, total)

  const forgot = []
  const fresh = []
  const learned = []
  cards.forEach((card, index) => {
    const status = statusMap[card.id]
    if (status === CARD_STATUS_FORGOT) forgot.push(index)
    else if (status === CARD_STATUS_LEARNED) learned.push(index)
    else fresh.push(index)
  })
  return [...shuffledIndices(forgot), ...shuffledIndices(fresh), ...shuffledIndices(learned)].slice(0, size)
}

/**
 * Тренажёр карточек одного материала (порт CardsPage из «Очевидно»).
 * Прогресс синхронизируется с сервером (users/{uid}/cardProgress);
 * без входа — локальный гостевой fallback в том же интерфейсе.
 */
export default function CardsStudy({
  materialKey, title, cards, backTo, backLabel = 'Вернуться к материалу', initialMode = '', initialCount = '',
}) {
  const { user } = useAuth()
  const uid = user?.uid ?? null
  const total = cards.length
  const topicGroups = useMemo(() => groupCardsByTopic(cards), [cards])
  const hasModes = topicGroups.length >= 2

  const [mode, setMode] = useState(() =>
    initialMode === 'daily' || initialMode === 'forgotten' ? initialMode : 'all',
  )
  const [selectedTopic, setSelectedTopic] = useState(() => topicGroups[0]?.name ?? null)
  const [shuffleAll, setShuffleAll] = useState(false)
  const [examCount, setExamCount] = useState(() => String(Math.min(12, Math.max(1, total))))
  const [dailyCount, setDailyCount] = useState(() => {
    const parsed = Number.parseInt(initialCount, 10)
    return String(Number.isFinite(parsed) && parsed > 0 ? parsed : Math.min(10, Math.max(1, total)))
  })
  const [ticket, setTicket] = useState(null)
  const [order, setOrder] = useState(() => identityOrder(total))
  const [baseOrder, setBaseOrder] = useState(() => identityOrder(total))
  const [position, setPosition] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [shuffled, setShuffled] = useState(false)
  const [motion, setMotion] = useState(null)
  const [statuses, setStatuses] = useState({})
  const [progressLoaded, setProgressLoaded] = useState(false)
  const [streakInfo, setStreakInfo] = useState({ streak: 0, practicedToday: false })
  const swipeStart = useRef(null)
  const suppressClick = useRef(false)
  const timersRef = useRef([])

  const deckTotal = order.length
  const card = cards[order[position]] ?? null

  const parsedExamCount = Number.parseInt(examCount, 10)
  const ticketSize = Number.isFinite(parsedExamCount)
    ? Math.min(Math.max(parsedExamCount, 1), total)
    : Math.min(12, Math.max(1, total))

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id))
    timersRef.current = []
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchCardProgress(uid, materialKey), fetchActivityDays(uid)])
      .then(([progress, days]) => {
        if (cancelled) return
        setStatuses(progress)
        setStreakInfo(computeStreak(days))
        setProgressLoaded(true)
      })
    return () => { cancelled = true }
  }, [uid, materialKey])

  const statusCounts = useMemo(() => {
    let learned = 0
    let forgot = 0
    for (const item of cards) {
      const status = statuses[item.id]
      if (status === CARD_STATUS_LEARNED) learned += 1
      else if (status === CARD_STATUS_FORGOT) forgot += 1
    }
    return { learned, forgot }
  }, [cards, statuses])

  const currentStatus = card ? (statuses[card.id] ?? null) : null

  const applyDeck = useCallback(
    (indices) => {
      clearTimers()
      setMotion(null)
      setOrder(indices)
      setBaseOrder(indices)
      setPosition(0)
      setFlipped(false)
      setShuffled(false)
    },
    [clearTimers],
  )

  const deckForMode = useCallback(
    (nextMode, topicName) => {
      if (nextMode === 'topic' && topicName) {
        const group = topicGroups.find((item) => item.name === topicName)
        if (group) return [...group.indices]
      }
      if (nextMode === 'exam' && ticket) return [...ticket]
      if (nextMode === 'daily') return dailyDeckIndices(cards, dailyCount, statuses)
      if (nextMode === 'forgotten') {
        return cards.flatMap((item, index) => (statuses[item.id] === CARD_STATUS_FORGOT ? [index] : []))
      }
      if (nextMode === 'all' && shuffleAll) return shuffledOrder(total)
      return identityOrder(total)
    },
    [topicGroups, ticket, shuffleAll, total, cards, statuses, dailyCount],
  )

  // Стартовый режим из ссылки применяем один раз после загрузки прогресса.
  const [initialApplied, setInitialApplied] = useState(false)
  if (
    progressLoaded &&
    !initialApplied &&
    (initialMode === 'daily' || initialMode === 'forgotten')
  ) {
    setInitialApplied(true)
    const indices = deckForMode(initialMode)
    setOrder(indices)
    setBaseOrder(indices)
    setPosition(0)
    setFlipped(false)
    setShuffled(false)
  }

  const goToPosition = useCallback(
    (targetPosition) => {
      if (deckTotal === 0) return
      const target = Math.min(Math.max(targetPosition, 0), deckTotal - 1)
      if (target === position || motion) return
      if (prefersReducedMotion()) {
        setPosition(target)
        setFlipped(false)
        return
      }
      clearTimers()
      const dir = target > position ? 'next' : 'prev'
      setMotion({ dir, phase: 'out' })
      timersRef.current.push(
        window.setTimeout(() => {
          setPosition(target)
          setFlipped(false)
          setMotion({ dir, phase: 'in' })
          timersRef.current.push(window.setTimeout(() => setMotion(null), 240))
        }, 200),
      )
    },
    [position, deckTotal, motion, clearTimers],
  )

  const move = useCallback(
    (delta) => goToPosition(position + delta),
    [goToPosition, position],
  )

  const positionByCard = useMemo(
    () => new Map(order.map((cardIndex, deckPosition) => [cardIndex, deckPosition])),
    [order],
  )

  const goToCard = useCallback(
    (cardIndex) => {
      const target = positionByCard.get(cardIndex)
      if (target !== undefined) goToPosition(target)
    },
    [positionByCard, goToPosition],
  )

  const flip = useCallback(() => {
    if (motion) return
    setFlipped((value) => !value)
  }, [motion])

  const mark = useCallback(
    (status) => {
      if (!card || !flipped || motion || !progressLoaded) return
      const cardId = card.id
      const cardIndex = order[position]
      const previousStatus = statuses[cardId] ?? null

      // Оптимистично обновляем UI; запись уходит на сервер следом.
      setStatuses((prev) => ({ ...prev, [cardId]: status }))
      setCardStatus(uid, materialKey, cardId, status)
      recordActivityDay(uid).then((days) => setStreakInfo(computeStreak(days))).catch(() => {})

      if (
        (mode === 'forgotten' || mode === 'daily') &&
        previousStatus === CARD_STATUS_FORGOT &&
        status === CARD_STATUS_LEARNED
      ) {
        const nextOrder = order.filter((_, index) => index !== position)
        clearTimers()
        setMotion(null)
        setOrder(nextOrder)
        setBaseOrder((prev) => prev.filter((index) => index !== cardIndex))
        setFlipped(false)
        setPosition(nextOrder.length ? Math.min(position, nextOrder.length - 1) : 0)
        return
      }

      if (position < deckTotal - 1) {
        move(1)
      } else {
        setFlipped(false)
      }
    },
    [card, flipped, motion, progressLoaded, order, position, mode, deckTotal, move, clearTimers, materialKey, statuses, uid],
  )

  const selectMode = useCallback(
    (nextMode) => {
      if (!nextMode || nextMode === mode) return
      setMode(nextMode)
      if (nextMode === 'topic') {
        const name = selectedTopic ?? topicGroups[0]?.name ?? null
        setSelectedTopic(name)
        applyDeck(deckForMode('topic', name))
      } else if (nextMode === 'exam') {
        if (ticket) {
          applyDeck([...ticket])
        } else {
          clearTimers()
          setMotion(null)
          setOrder([])
          setBaseOrder([])
          setPosition(0)
          setFlipped(false)
          setShuffled(false)
        }
      } else {
        applyDeck(deckForMode(nextMode))
      }
    },
    [mode, selectedTopic, topicGroups, ticket, applyDeck, deckForMode, clearTimers],
  )

  const selectTopic = useCallback(
    (name) => {
      setSelectedTopic(name)
      setMode('topic')
      applyDeck(deckForMode('topic', name))
    },
    [applyDeck, deckForMode],
  )

  const generateTicket = useCallback(() => {
    const next = buildTicket(cards, ticketSize)
    if (next.length === 0) return
    setTicket(next)
    setMode('exam')
    applyDeck(next)
  }, [cards, ticketSize, applyDeck])

  const rebuildDaily = useCallback(() => {
    applyDeck(dailyDeckIndices(cards, dailyCount, statuses))
  }, [applyDeck, cards, dailyCount, statuses])

  const shuffle = useCallback(() => {
    clearTimers()
    setMotion(null)
    setOrder((prev) => shuffledOrder(prev.length).map((index) => prev[index]))
    setPosition(0)
    setFlipped(false)
    setShuffled(true)
  }, [clearTimers])

  const reset = useCallback(() => {
    applyDeck([...baseOrder])
  }, [applyDeck, baseOrder])

  useEffect(() => {
    const onKey = (event) => {
      const target = event.target
      const tag = target instanceof HTMLElement ? target.tagName : ''
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return
      if (event.key === ' ' || event.key === 'Enter') {
        if (tag === 'BUTTON' || tag === 'A') return
        event.preventDefault()
        flip()
      } else if (event.key === 'ArrowLeft') {
        move(-1)
      } else if (event.key === 'ArrowRight') {
        move(1)
      } else if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key === '1') {
        mark(CARD_STATUS_FORGOT)
      } else if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key === '2') {
        mark(CARD_STATUS_LEARNED)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [flip, move, mark])

  const onTouchStart = (event) => {
    const touch = event.touches[0]
    swipeStart.current = { x: touch.clientX, y: touch.clientY }
  }

  const onTouchEnd = (event) => {
    const start = swipeStart.current
    swipeStart.current = null
    if (!start) return
    const touch = event.changedTouches[0]
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      suppressClick.current = true
      window.setTimeout(() => {
        suppressClick.current = false
      }, 350)
      move(dx < 0 ? 1 : -1)
    }
  }

  const onCardClick = () => {
    if (suppressClick.current) return
    flip()
  }

  const countLabel =
    deckTotal > 0 && deckTotal !== total
      ? `${deckTotal} из ${total} ${cardsWord(total)}`
      : `${total} ${cardsWord(total)}`

  const progressLabel =
    progressLoaded && statusCounts.learned + statusCounts.forgot > 0
      ? ` · Выучено: ${statusCounts.learned} · Забыто: ${statusCounts.forgot}`
      : ''

  const modeOptions = [
    { value: 'all', label: 'Все' },
    ...(hasModes ? [{ value: 'topic', label: 'По теме' }] : []),
    { value: 'daily', label: 'На день' },
    { value: 'forgotten', label: progressLoaded ? `Забытые (${statusCounts.forgot})` : 'Забытые' },
    ...(hasModes ? [{ value: 'exam', label: 'Билет' }] : []),
  ]

  return (
    <div className="cards-page">
      <header className="cards-head">
        <h1>Проверка знаний</h1>
        <p className="cards-sub">
          {title} · {countLabel}
          {progressLabel}
          {streakInfo.streak > 0 && (
            <span className={`daily-streak-sub${streakInfo.practicedToday ? ' is-active' : ''}`}>
              <Flame size={13} aria-hidden="true" />
              {streakInfo.streak} {dayWord(streakInfo.streak)} подряд
            </span>
          )}
        </p>
        {!user && (
          <p className="cards-mode-note">
            Вы тренируетесь как гость — прогресс хранится только в этом браузере.
            Войдите, чтобы он синхронизировался между устройствами.
          </p>
        )}
      </header>

      {total > 0 && (
        <div className="cards-modes">
          <GlassTabs
            aria-label="Режим тренировки"
            size="sm"
            className="w-full [&>*]:flex-1 [&>*]:min-w-0"
            options={modeOptions}
            value={mode}
            onValueChange={selectMode}
          />

          {mode === 'all' && (
            <label className="cards-mode-option">
              <input
                type="checkbox"
                checked={shuffleAll}
                onChange={(event) => {
                  const next = event.target.checked
                  setShuffleAll(next)
                  applyDeck(next ? shuffledOrder(total) : identityOrder(total))
                }}
              />
              Перемешать
            </label>
          )}

          {mode === 'topic' && (
            <div className="cards-topic-chips">
              {topicGroups.map((group, index) => {
                const active = selectedTopic === group.name
                return (
                  <GlassButton
                    key={group.name}
                    size="sm"
                    material={active ? 'tinted' : undefined}
                    className={active ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900' : undefined}
                    onClick={() => selectTopic(group.name)}
                    title={`${group.name} — ${group.indices.length} ${cardsWord(group.indices.length)}`}
                  >
                    {topicLabel(group.name, index)} ({group.indices.length})
                  </GlassButton>
                )
              })}
            </div>
          )}

          {mode === 'daily' && (
            <>
              <div className="cards-exam">
                <label className="cards-exam-label" htmlFor="cards-daily-count">
                  Вопросов
                  <span style={{ width: 88 }}>
                    <GlassInput
                      id="cards-daily-count"
                      type="number"
                      min={1}
                      max={total}
                      value={dailyCount}
                      onValueChange={setDailyCount}
                      optics={{ shadow: 0.65, shadowSoftness: 2 }}
                    />
                  </span>
                </label>
                <GlassButton size="sm" icon={<Zap size={14} aria-hidden="true" />} onClick={rebuildDaily}>
                  Новая подборка
                </GlassButton>
              </div>
              <p className="cards-mode-note">
                Ежедневная тренировка по этому материалу: сначала забытые, затем новые карточки.
                Выученная карточка покидает подборку.
              </p>
            </>
          )}

          {mode === 'forgotten' && (
            <p className="cards-mode-note">
              Только карточки, отмеченные «Забыл». Отметьте «Выучил» — карточка уйдёт из этой подборки.
            </p>
          )}

          {mode === 'exam' && (
            <div className="cards-exam">
              <label className="cards-exam-label" htmlFor="cards-exam-count">
                Вопросов
                <span style={{ width: 88 }}>
                  <GlassInput
                    id="cards-exam-count"
                    type="number"
                    min={1}
                    max={total}
                    value={examCount}
                    onValueChange={setExamCount}
                    optics={{ shadow: 0.65, shadowSoftness: 2 }}
                  />
                </span>
              </label>
              <GlassButton size="sm" icon={<Ticket size={14} aria-hidden="true" />} onClick={generateTicket}>
                {ticket ? 'Новый билет' : 'Сформировать билет'}
              </GlassButton>
            </div>
          )}
        </div>
      )}

      {card ? (
        <>
          {mode === 'all' && deckTotal > 1 && (
            <CardIndexStrip
              cards={cards}
              statuses={statuses}
              currentCardIndex={order[position]}
              onSelect={goToCard}
            />
          )}
          <FlashcardDeck
            card={card}
            status={currentStatus}
            flipped={flipped}
            motion={motion}
            position={position}
            deckTotal={deckTotal}
            onCardClick={onCardClick}
            onTouchStart={onTouchStart}
            onTouchEnd={onTouchEnd}
            onMove={move}
            onMark={mark}
            markDisabled={!progressLoaded}
            metaActions={(
              <>
                <GlassButton size="sm" icon={<Shuffle size={14} aria-hidden="true" />} onClick={shuffle}>
                  Перемешать
                </GlassButton>
                {shuffled && (
                  <GlassButton size="sm" icon={<RotateCcw size={14} aria-hidden="true" />} onClick={reset}>
                    Сброс
                  </GlassButton>
                )}
              </>
            )}
          />
        </>
      ) : total === 0 ? (
        <p className="mat-empty">Для этого материала пока нет карточек.</p>
      ) : mode === 'forgotten' ? (
        <div className="cards-empty">
          <p>
            {progressLoaded
              ? 'Забытых карточек пока нет. Переверните карточку и отметьте «Забыл» — она появится в этой подборке.'
              : 'Загрузка прогресса…'}
          </p>
          {progressLoaded && (
            <GlassButton onClick={() => selectMode('all')}>Весь материал</GlassButton>
          )}
        </div>
      ) : mode === 'exam' && !ticket ? (
        <p className="mat-empty">Сформируйте билет, чтобы начать тренировку.</p>
      ) : (
        <p className="mat-empty">Выберите карточки для тренировки.</p>
      )}

      <Link className="back-link" to={backTo}>
        <ChevronLeft size={14} aria-hidden="true" />
        {backLabel}
      </Link>
    </div>
  )
}
