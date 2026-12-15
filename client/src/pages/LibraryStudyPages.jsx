import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Check, EyeOff, Flame, RotateCcw, ShieldCheck, Ticket, Trash2, Zap } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import LoadingScreen from '../components/LoadingScreen.jsx'
import CardsStudy, { computeStreak } from '../components/library/CardsStudy.jsx'
import TestStudy from '../components/library/TestStudy.jsx'
import FlashcardDeck from '../components/library/FlashcardDeck.jsx'
import { parseCards, shuffledOrder } from '../components/library/cards.js'
import { parseTests } from '../components/library/tests.js'
import { askConfirm } from '../components/ConfirmDialog.jsx'
import { useAuth } from '../context/AuthContext'
import {
  CARD_STATUS_FORGOT,
  fetchActivityDays, fetchAllCardProgress, fetchPublicMaterial, fetchPublicMaterials,
  fetchPendingPublicMaterials, setPublicMaterialStatus, deletePublicMaterialDoc,
  getGroupFile, recordActivityDay, setCardStatus,
  fetchOpenReports, closeReport, notifyAuthorModeration,
} from '../firebase/data'
import { deletePublicFile, resolveMaterialFileUrl } from '../firebase/yandexStorage'

const textCache = new Map()

function fetchText(url) {
  if (!url) return Promise.reject(new Error('Нет ссылки на файл'))
  if (!textCache.has(url)) {
    const request = fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch((err) => { textCache.delete(url); throw err })
    textCache.set(url, request)
  }
  return textCache.get(url)
}

function BackBar({ to, label }) {
  const navigate = useNavigate()
  return (
    <div className="subject-page-head">
      <GlassButton icon={<ArrowLeft />} onClick={() => navigate(to)}>{label}</GlassButton>
    </div>
  )
}

function NotReady({ to, label, text }) {
  return (
    <div className="wrap page-materials">
      <BackBar to={to} label={label} />
      <p className="mat-empty-page">{text}</p>
    </div>
  )
}

/* ------------------------------- Карточки материала библиотеки ------------------------------- */

export function LibraryCardsPage() {
  const { materialId } = useParams()
  const { user } = useAuth()
  const [params] = useSearchParams()
  const [state, setState] = useState(null) // { material, cards } | { error }

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const material = await fetchPublicMaterial(materialId)
        if (!material) throw new Error('Материал не найден или ещё не опубликован.')
        const idToken = user ? await user.getIdToken() : null
        const source = await resolveMaterialFileUrl(material, 'cards', { idToken })
        if (!source) throw new Error('У этого материала нет файла карточек.')
        const text = await fetchText(source)
        const cards = parseCards(text)
        if (!cancelled) setState({ material, cards })
      } catch (err) {
        if (!cancelled) setState({ error: err.message || 'Не удалось загрузить карточки.' })
      }
    })()
    return () => { cancelled = true }
  }, [materialId, user])

  if (!state) return <LoadingScreen label="Загрузка карточек" />
  if (state.error) {
    return <NotReady to={`/library/${materialId}`} label="К материалу" text={state.error} />
  }

  return (
    <div className="wrap page-materials">
      <BackBar to={`/library/${materialId}`} label="К материалу" />
      <CardsStudy
        materialKey={state.material.id}
        title={state.material.title}
        cards={state.cards}
        backTo={`/library/${materialId}`}
        initialMode={params.get('mode') ?? ''}
        initialCount={params.get('count') ?? ''}
      />
    </div>
  )
}

/* ------------------------------- Тест материала библиотеки ------------------------------- */

export function LibraryTestPage() {
  const { materialId } = useParams()
  const { user } = useAuth()
  const [state, setState] = useState(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const material = await fetchPublicMaterial(materialId)
        if (!material) throw new Error('Материал не найден или ещё не опубликован.')
        const idToken = user ? await user.getIdToken() : null
        const source = await resolveMaterialFileUrl(material, 'test', { idToken })
        if (!source) throw new Error('У этого материала нет файла теста.')
        const text = await fetchText(source)
        const questions = parseTests(text)
        if (!cancelled) setState({ material, questions })
      } catch (err) {
        if (!cancelled) setState({ error: err.message || 'Не удалось загрузить тест.' })
      }
    })()
    return () => { cancelled = true }
  }, [materialId, user])

  if (!state) return <LoadingScreen label="Загрузка теста" />
  if (state.error) {
    return <NotReady to={`/library/${materialId}`} label="К материалу" text={state.error} />
  }

  return (
    <div className="wrap page-materials">
      <BackBar to={`/library/${materialId}`} label="К материалу" />
      <TestStudy
        materialKey={state.material.id}
        title={state.material.title}
        questions={state.questions}
        backTo={`/library/${materialId}`}
      />
    </div>
  )
}

/* ------------------------------- Групповые карточки и тесты ------------------------------- */

function useGroupStudyFile(kind) {
  const { groupId, fileId } = useParams()
  const [state, setState] = useState(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const file = await getGroupFile(groupId, fileId)
        if (!file) throw new Error('Файл не найден.')
        if (!file.url) throw new Error('У файла нет содержимого.')
        const text = await fetchText(file.url)
        const parsed = kind === 'cards' ? parseCards(text) : parseTests(text)
        if (!cancelled) setState({ file, parsed })
      } catch (err) {
        if (!cancelled) setState({ error: err.message || 'Не удалось открыть файл.' })
      }
    })()
    return () => { cancelled = true }
  }, [groupId, fileId, kind])

  return { groupId, state }
}

function groupBackTo(groupId, file) {
  return file?.subject
    ? `/g/${groupId}/materials/${encodeURIComponent(file.subject)}`
    : `/g/${groupId}/materials`
}

export function GroupCardsPage() {
  const { groupId, state } = useGroupStudyFile('cards')
  if (!state) return <LoadingScreen label="Загрузка карточек" />
  if (state.error) {
    return <NotReady to={`/g/${groupId}/materials`} label="К материалам" text={state.error} />
  }
  const backTo = groupBackTo(groupId, state.file)
  return (
    <div className="wrap page-materials">
      <BackBar to={backTo} label="К материалам предмета" />
      <CardsStudy
        materialKey={`group:${groupId}:${state.file.id}`}
        title={state.file.title || 'Карточки'}
        cards={state.parsed}
        backTo={backTo}
        backLabel="Вернуться к предмету"
      />
    </div>
  )
}

export function GroupTestPage() {
  const { groupId, state } = useGroupStudyFile('test')
  if (!state) return <LoadingScreen label="Загрузка теста" />
  if (state.error) {
    return <NotReady to={`/g/${groupId}/materials`} label="К материалам" text={state.error} />
  }
  const backTo = groupBackTo(groupId, state.file)
  return (
    <div className="wrap page-materials">
      <BackBar to={backTo} label="К материалам предмета" />
      <TestStudy
        materialKey={`group:${groupId}:${state.file.id}`}
        title={state.file.title || 'Тест'}
        questions={state.parsed}
        backTo={backTo}
        backLabel="Вернуться к предмету"
      />
    </div>
  )
}

/* ------------------------------- Ежедневная тренировка по всей библиотеке ------------------------------- */

function shuffledCopy(list) {
  return shuffledOrder(list.length).map((index) => list[index])
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  )
}

export function LibraryTrainingPage() {
  const { user } = useAuth()
  const uid = user?.uid ?? null
  const [loaded, setLoaded] = useState(false)
  const [entries, setEntries] = useState([])
  const [progress, setProgress] = useState({})
  const [deck, setDeck] = useState([])
  const [position, setPosition] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [motion, setMotion] = useState(null)
  const [done, setDone] = useState(false)
  const [sessionMarks, setSessionMarks] = useState({})
  const [countInput, setCountInput] = useState('10')
  const [streakInfo, setStreakInfo] = useState({ streak: 0, practicedToday: false })
  const swipeStart = useRef(null)
  const suppressClick = useRef(false)
  const timersRef = useRef([])

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id))
    timersRef.current = []
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  const buildDeck = useCallback((allEntries, progressMap, countValue) => {
    const total = allEntries.length
    if (!total) return []
    const parsed = Number.parseInt(countValue, 10)
    const size = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), total) : Math.min(10, total)
    const forgot = []
    const rest = []
    for (const entry of allEntries) {
      if (progressMap[entry.key] === CARD_STATUS_FORGOT) forgot.push(entry)
      else rest.push(entry)
    }
    return [...shuffledCopy(forgot), ...shuffledCopy(rest)].slice(0, size)
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const materials = await fetchPublicMaterials()
        const withCards = materials.filter((m) => m.cardsUrl || m.kind === 'cards')
        const loadedEntries = (
          await Promise.all(withCards.map(async (material) => {
            try {
              const text = await fetchText(material.cardsUrl || material.url)
              return parseCards(text).map((card) => ({
                key: `${material.id}:${card.id}`, material, card,
              }))
            } catch {
              return []
            }
          }))
        ).flat()
        const [records, days] = await Promise.all([
          fetchAllCardProgress(uid),
          fetchActivityDays(uid),
        ])
        if (cancelled) return
        const progressMap = {}
        for (const record of records) progressMap[`${record.materialId}:${record.cardId}`] = record.status
        setEntries(loadedEntries)
        setProgress(progressMap)
        setStreakInfo(computeStreak(days))
        setDeck(buildDeck(loadedEntries, progressMap, '10'))
        setLoaded(true)
      } catch {
        if (!cancelled) setLoaded(true)
      }
    })()
    return () => { cancelled = true }
  }, [uid, buildDeck])

  const deckTotal = deck.length
  const entry = deck[position] ?? null
  const card = entry?.card ?? null
  const currentStatus = entry ? (progress[entry.key] ?? null) : null

  const sessionCounts = useMemo(() => {
    let learned = 0
    let forgot = 0
    for (const status of Object.values(sessionMarks)) {
      if (status === 'learned') learned += 1
      else if (status === 'forgot') forgot += 1
    }
    return { learned, forgot, marked: learned + forgot }
  }, [sessionMarks])

  const move = useCallback((delta) => {
    if (deckTotal === 0 || done) return
    const target = Math.min(Math.max(position + delta, 0), deckTotal - 1)
    if (target === position || motion) return
    if (prefersReducedMotion()) {
      setPosition(target)
      setFlipped(false)
      return
    }
    clearTimers()
    const dir = delta > 0 ? 'next' : 'prev'
    setMotion({ dir, phase: 'out' })
    timersRef.current.push(
      window.setTimeout(() => {
        setPosition(target)
        setFlipped(false)
        setMotion({ dir, phase: 'in' })
        timersRef.current.push(window.setTimeout(() => setMotion(null), 240))
      }, 200),
    )
  }, [position, deckTotal, motion, clearTimers, done])

  const flip = useCallback(() => {
    if (motion || done) return
    setFlipped((value) => !value)
  }, [motion, done])

  const mark = useCallback((status) => {
    if (!entry || !flipped || motion || !loaded || done) return
    setProgress((prev) => ({ ...prev, [entry.key]: status }))
    setCardStatus(uid, entry.material.id, entry.card.id, status)
    recordActivityDay(uid).then((days) => setStreakInfo(computeStreak(days))).catch(() => {})
    setSessionMarks((prev) => ({ ...prev, [entry.key]: status }))
    if (position < deckTotal - 1) {
      move(1)
    } else {
      setFlipped(false)
      setDone(true)
    }
  }, [entry, flipped, motion, loaded, done, position, deckTotal, move, uid])

  const generateNew = useCallback(() => {
    clearTimers()
    setMotion(null)
    setDeck(buildDeck(entries, progress, countInput))
    setPosition(0)
    setFlipped(false)
    setDone(false)
    setSessionMarks({})
  }, [clearTimers, countInput, progress, entries, buildDeck])

  const restartSame = useCallback(() => {
    clearTimers()
    setMotion(null)
    setPosition(0)
    setFlipped(false)
    setDone(false)
    setSessionMarks({})
  }, [clearTimers])

  useEffect(() => {
    const onKey = (event) => {
      const target = event.target
      const tag = target instanceof HTMLElement ? target.tagName : ''
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return
      if (event.key === ' ' || event.key === 'Enter') {
        if (tag === 'BUTTON' || tag === 'A') return
        event.preventDefault()
        flip()
      } else if (event.key === 'ArrowLeft') move(-1)
      else if (event.key === 'ArrowRight') move(1)
      else if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key === '1') mark(CARD_STATUS_FORGOT)
      else if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key === '2') mark('learned')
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
      window.setTimeout(() => { suppressClick.current = false }, 350)
      move(dx < 0 ? 1 : -1)
    }
  }

  if (!loaded) return <LoadingScreen label="Собираем тренировку" />

  return (
    <div className="wrap page-materials">
      <BackBar to="/library" label="В библиотеку" />
      <div className="cards-page">
        <header className="cards-head">
          <h1>Ежедневная тренировка</h1>
          <p className="cards-sub">
            {deckTotal !== entries.length
              ? `${deckTotal} карточек · со всех материалов, всего карточек: ${entries.length}`
              : `${entries.length} карточек со всех материалов`}
            {streakInfo.streak > 0 && (
              <span className={`daily-streak-sub${streakInfo.practicedToday ? ' is-active' : ''}`}>
                <Flame size={13} aria-hidden="true" />
                {streakInfo.streak} дн. подряд
              </span>
            )}
          </p>
          {!user && (
            <p className="cards-mode-note">
              Вы тренируетесь как гость — прогресс хранится только в этом браузере.
            </p>
          )}
        </header>

        {entries.length > 0 && (
          <div className="cards-modes">
            <div className="cards-exam">
              <label className="cards-exam-label" htmlFor="training-count">
                Вопросов
                <span style={{ width: 88 }}>
                  <GlassInput
                    id="training-count"
                    type="number"
                    min={1}
                    max={entries.length}
                    value={countInput}
                    onValueChange={setCountInput}
                    optics={{ shadow: 0.65, shadowSoftness: 2 }}
                  />
                </span>
              </label>
              <GlassButton size="sm" icon={<Ticket size={14} aria-hidden="true" />} onClick={generateNew}>
                Новый вариант
              </GlassButton>
            </div>
            <p className="cards-mode-note">
              Случайная подборка по всей библиотеке; забытые карточки попадают в неё в первую очередь.
            </p>
          </div>
        )}

        {entries.length === 0 ? (
          <p className="mat-empty">Карточек пока нет ни в одном опубликованном материале.</p>
        ) : done ? (
          <section className="daily-done" aria-label="Итог тренировки">
            <span className="daily-done-icon" aria-hidden="true"><Check size={26} /></span>
            <h2>Тренировка пройдена</h2>
            <p className="daily-done-stats">
              Оценено: {sessionCounts.marked} · Выучил: {sessionCounts.learned} · Забыл: {sessionCounts.forgot}
            </p>
            <div className="daily-done-actions">
              <GlassButton
                material="tinted"
                className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                icon={<Ticket size={15} aria-hidden="true" />}
                onClick={generateNew}
              >
                Новый вариант
              </GlassButton>
              <GlassButton icon={<RotateCcw size={14} aria-hidden="true" />} onClick={restartSame}>
                Перепройти эти же
              </GlassButton>
              <Link className="back-link" to="/library">В библиотеку</Link>
            </div>
          </section>
        ) : entry && card ? (
          <FlashcardDeck
            card={card}
            materialLabel={entry.material.title}
            status={currentStatus}
            flipped={flipped}
            motion={motion}
            position={position}
            deckTotal={deckTotal}
            onCardClick={() => { if (!suppressClick.current) flip() }}
            onTouchStart={onTouchStart}
            onTouchEnd={onTouchEnd}
            onMove={move}
            onMark={mark}
            markDisabled={!loaded}
          />
        ) : (
          <p className="mat-empty">Выберите карточки для тренировки.</p>
        )}
      </div>
    </div>
  )
}

/* ------------------------------- Модерация публичных материалов ------------------------------- */

export function LibraryModerationPage() {
  const { user, isLegacyAdmin } = useAuth()
  const navigate = useNavigate()
  const [items, setItems] = useState(null)
  const [busyId, setBusyId] = useState('')
  const [reports, setReports] = useState(null)
  const [busyReport, setBusyReport] = useState('')

  const load = useCallback(async () => {
    try {
      setItems(await fetchPendingPublicMaterials(50))
    } catch {
      setItems([])
    }
    try {
      setReports(await fetchOpenReports(50))
    } catch {
      setReports([])
    }
  }, [])

  useEffect(() => {
    if (!isLegacyAdmin) return undefined
    let cancelled = false
    fetchPendingPublicMaterials(50)
      .then((rows) => { if (!cancelled) setItems(rows) })
      .catch(() => { if (!cancelled) setItems([]) })
    fetchOpenReports(50)
      .then((rows) => { if (!cancelled) setReports(rows) })
      .catch(() => { if (!cancelled) setReports([]) })
    return () => { cancelled = true }
  }, [isLegacyAdmin])

  if (!user) {
    return <NotReady to="/library" label="В библиотеку" text="Модерация доступна администратору приложения." />
  }
  if (!isLegacyAdmin) {
    return (
      <div className="wrap page-materials">
        <BackBar to="/library" label="В библиотеку" />
        <p className="mat-empty-page">Очередь проверки видит только администратор приложения.</p>
      </div>
    )
  }
  if (!items) return <LoadingScreen label="Загрузка очереди" />

  const act = async (material, action) => {
    if (action === 'delete') {
      if (!(await askConfirm(`Удалить материал «${material.title}» безвозвратно? Автор получит уведомление.`, 'Удалить'))) return
    }
    setBusyId(material.id)
    try {
      if (action === 'delete') {
        if (material.storagePath) {
          try {
            await deletePublicFile(material.storagePath, { idToken: await user.getIdToken() })
          } catch (err) { console.error(err) }
        }
        await deletePublicMaterialDoc(material.id)
        await notifyAuthorModeration({ authorId: material.authorId, materialTitle: material.title })
      } else {
        await setPublicMaterialStatus(material.id, action === 'publish' ? 'published' : 'hidden')
      }
      setItems((prev) => prev.filter((m) => m.id !== material.id))
    } catch (err) {
      console.error(err)
    } finally {
      setBusyId('')
    }
  }

  const actOnReport = async (report, action) => {
    if (action === 'delete') {
      if (!(await askConfirm('Удалить материал по этой жалобе безвозвратно? Автор получит уведомление с причиной.', 'Удалить материал'))) return
    }
    setBusyReport(report.id)
    try {
      if (action === 'delete') {
        const material = await fetchPublicMaterial(report.materialId).catch(() => null)
        if (material) {
          if (material.storagePath) {
            try {
              await deletePublicFile(material.storagePath, { idToken: await user.getIdToken() })
            } catch (err) { console.error(err) }
          }
          await deletePublicMaterialDoc(material.id)
          await notifyAuthorModeration({
            authorId: material.authorId,
            materialTitle: material.title,
            reason: report.reason,
          })
          setItems((prev) => (prev ?? []).filter((m) => m.id !== material.id))
        }
      }
      await closeReport(report.id)
      setReports((prev) => (prev ?? []).filter((r) => r.id !== report.id))
    } catch (err) {
      console.error(err)
    } finally {
      setBusyReport('')
    }
  }

  return (
    <div className="wrap page-materials">
      <BackBar to="/library" label="В библиотеку" />
      <header className="page-head">
        <span className="page-head-icon" aria-hidden="true"><ShieldCheck /></span>
        <div className="page-head-text">
          <h1>Модерация</h1>
          <p>
            Материалы, ожидающие проверки: {items.length}
            {reports?.length ? ` · открытых жалоб: ${reports.length}` : ''}
          </p>
        </div>
      </header>

      {reports && reports.length > 0 && (
        <section aria-label="Жалобы на материалы" style={{ marginBottom: 26 }}>
          <div className="lib-section-head">
            <h2 className="lib-section-title">Жалобы ({reports.length})</h2>
          </div>
          <div className="mat-list">
            {reports.map((r) => (
              <div key={r.id} className="moderation-row">
                <div className="moderation-main" style={{ cursor: 'default' }}>
                  <span className="subject-card-name">{r.reason}</span>
                  <span className="subject-card-meta">
                    {r.createdAt?.toDate?.()?.toLocaleDateString('ru-RU') ?? ''}
                  </span>
                </div>
                <div className="moderation-actions">
                  <GlassButton
                    size="sm"
                    disabled={busyReport === r.id}
                    onClick={() => navigate(`/library/${r.materialId}`)}
                  >
                    Открыть материал
                  </GlassButton>
                  <GlassButton
                    size="sm"
                    material="tinted"
                    className="bg-red-600 text-white"
                    icon={<Trash2 size={14} aria-hidden="true" />}
                    disabled={busyReport === r.id}
                    onClick={() => actOnReport(r, 'delete')}
                  >
                    Удалить материал
                  </GlassButton>
                  <GlassButton
                    size="sm"
                    disabled={busyReport === r.id}
                    onClick={() => actOnReport(r, 'close')}
                  >
                    Закрыть жалобу
                  </GlassButton>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {items.length === 0 ? (
        <p className="mat-empty-page">Очередь пуста — новых материалов на проверке нет.</p>
      ) : (
        <div className="mat-list">
          {items.map((m) => (
            <div key={m.id} className="moderation-row">
              <button
                type="button"
                className="moderation-main"
                onClick={() => navigate(`/library/${m.id}`)}
              >
                <span className="subject-card-name">{m.title}</span>
                <span className="subject-card-meta">
                  {[m.subjectName, m.teacher, m.authorName, m.universityName, m.faculty]
                    .filter(Boolean).join(' · ')}
                </span>
              </button>
              <div className="moderation-actions">
                <GlassButton
                  size="sm"
                  material="tinted"
                  className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                  icon={<Check size={14} aria-hidden="true" />}
                  disabled={busyId === m.id}
                  onClick={() => act(m, 'publish')}
                >
                  Опубликовать
                </GlassButton>
                <GlassButton
                  size="sm"
                  icon={<EyeOff size={14} aria-hidden="true" />}
                  disabled={busyId === m.id}
                  onClick={() => act(m, 'hide')}
                >
                  Скрыть
                </GlassButton>
                <GlassButton
                  size="sm"
                  material="tinted"
                  className="bg-red-600 text-white"
                  icon={<Trash2 size={14} aria-hidden="true" />}
                  disabled={busyId === m.id}
                  onClick={() => act(m, 'delete')}
                >
                  Удалить
                </GlassButton>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="library-actions">
        <GlassButton icon={<Zap size={15} aria-hidden="true" />} onClick={load}>Обновить очередь</GlassButton>
      </div>
    </div>
  )
}
