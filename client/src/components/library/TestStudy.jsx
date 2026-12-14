import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Check, ChevronLeft, ChevronRight, RotateCcw, Shuffle, X } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { isMathAnswerCorrect } from './math.js'
import Markdown from './Markdown.jsx'

// MathLive (~тяжёлый) грузится только когда тест реально открыт.
const MathInput = lazy(() => import('./MathInput.jsx'))
import { useAuth } from '../../context/AuthContext'
import { fetchTestProgress, saveTestAttempt } from '../../firebase/data'

// Вопросы/ответы в файлах тестов — голый LaTeX без $. Оборачиваем в $...$,
// если команд вида \frac нет делимитеров, чтобы KaTeX их отрисовал.
function mathSource(text) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed || trimmed.includes('$') || trimmed.includes('\\(') || trimmed.includes('\\[')) return text
  return /\\[a-zA-Z]+/.test(trimmed) ? `$${trimmed}$` : text
}

function shuffledOrder(length) {
  const order = Array.from({ length }, (_, index) => index)
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return order
}

/**
 * Тест по материалу (порт TestPage из «Очевидно»): ввод ответа —
 * с математической клавиатурой, проверка с нормализацией LaTeX,
 * попытки и лучший результат синхронизируются с сервером.
 */
export default function TestStudy({
  materialKey, title, questions, backTo, backLabel = 'Вернуться к материалу',
}) {
  const { user } = useAuth()
  const uid = user?.uid ?? null
  const total = questions.length
  const [order, setOrder] = useState(() => shuffledOrder(total))
  const [position, setPosition] = useState(0)
  const [answers, setAnswers] = useState(() => Array(total).fill(''))
  const [submitted, setSubmitted] = useState(false)
  const [results, setResults] = useState(null)
  const [stats, setStats] = useState(null)
  const swipeStart = useRef(null)

  useEffect(() => {
    let cancelled = false
    fetchTestProgress(uid, materialKey).then((progress) => {
      if (!cancelled) setStats(progress)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [uid, materialKey])

  const questionIndex = order[position]
  const question = questions[questionIndex]
  const value = answers[questionIndex] ?? ''
  const answeredCount = answers.filter((item) => item.trim() !== '').length
  const correctCount = results ? results.filter(Boolean).length : 0

  const setValue = useCallback((nextValue) => {
    if (submitted) return
    setAnswers((prev) => {
      const next = [...prev]
      next[questionIndex] = nextValue
      return next
    })
  }, [submitted, questionIndex])

  const move = useCallback((delta) => {
    setPosition((current) => Math.min(Math.max(current + delta, 0), total - 1))
  }, [total])

  const shuffle = useCallback(() => {
    setOrder(shuffledOrder(total))
    setPosition(0)
    setSubmitted(false)
    setResults(null)
  }, [total])

  const reset = useCallback(() => {
    setOrder(Array.from({ length: total }, (_, index) => index))
    setPosition(0)
    setSubmitted(false)
    setResults(null)
  }, [total])

  const submit = useCallback(() => {
    if (submitted || total === 0) return
    const nextResults = questions.map((item, index) =>
      isMathAnswerCorrect(answers[index], item.answers),
    )
    const correct = nextResults.filter(Boolean).length
    setResults(nextResults)
    setSubmitted(true)
    saveTestAttempt(uid, materialKey, correct, total)
      .then((progress) => { if (progress) setStats(progress) })
      .catch(() => {})
  }, [submitted, total, questions, answers, materialKey, uid])

  const retry = useCallback(() => {
    setAnswers(Array(total).fill(''))
    setSubmitted(false)
    setResults(null)
    setOrder(shuffledOrder(total))
    setPosition(0)
  }, [total])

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
      move(dx < 0 ? 1 : -1)
    }
  }

  useEffect(() => {
    const onKey = (event) => {
      const target = event.target
      const tag = target instanceof HTMLElement ? target.tagName : ''
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return
      if (event.key === 'ArrowLeft') move(-1)
      else if (event.key === 'ArrowRight') move(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [move])

  if (total === 0 || !question) {
    return (
      <div className="test-page">
        <p className="mat-empty">Для этого материала пока нет теста.</p>
        <Link className="back-link" to={backTo}>
          <ArrowLeft size={14} aria-hidden="true" />
          {backLabel}
        </Link>
      </div>
    )
  }

  const isCorrect = submitted ? (results?.[questionIndex] ?? false) : null

  return (
    <div className="test-page">
      <header className="test-head">
        <h1>Тест</h1>
        <p className="test-sub">
          {title} · {total} {total === 1 ? 'вопрос' : total < 5 ? 'вопроса' : 'вопросов'}
        </p>
        {stats && (
          <p className="test-stats">
            Лучший результат: {stats.bestCorrect}/{stats.bestTotal} · попыток: {stats.attempts.length}
          </p>
        )}
        {!user && (
          <p className="test-stats">
            Гостевой режим: результат теста хранится только в этом браузере.
          </p>
        )}
      </header>

      <div className="test-progress">
        <span style={{ width: `${(answeredCount / total) * 100}%` }} />
      </div>
      <p className="test-progress-text">
        Отвечено: {answeredCount} / {total}
        {submitted && ` · Верно: ${correctCount} / ${total}`}
      </p>

      {submitted && (
        <div className={`test-result ${correctCount === total ? 'is-perfect' : ''}`}>
          <strong>{correctCount} из {total}</strong>
          <span>{correctCount === total ? 'Отлично!' : 'Повторите материал и попробуйте снова.'}</span>
        </div>
      )}

      <div className="test-dots" role="tablist" aria-label="Вопросы">
        {order.map((_, index) => {
          const qIdx = order[index]
          const status = submitted
            ? (results?.[qIdx] ? 'is-correct' : 'is-wrong')
            : answers[qIdx]?.trim()
              ? 'is-answered'
              : ''
          return (
            <button
              key={index}
              type="button"
              role="tab"
              aria-selected={index === position}
              className={`test-dot${index === position ? ' is-active' : ''} ${status}`}
              onClick={() => setPosition(index)}
              aria-label={`Вопрос ${index + 1}`}
            />
          )
        })}
      </div>

      <section
        className={`test-question${submitted ? (isCorrect ? ' is-correct' : ' is-wrong') : ''}`}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <div className="test-question-head">
          <span className="test-question-number">
            {position + 1} / {total}
          </span>
          {submitted && (
            <span className={`test-mark ${isCorrect ? 'is-correct' : 'is-wrong'}`}>
              {isCorrect ? <Check size={14} /> : <X size={14} />}
            </span>
          )}
        </div>
        <div className="test-question-body library-md">
          <Markdown source={mathSource(question.question)} />
        </div>
        <Suspense fallback={<p className="muted">Загружаем математическую клавиатуру…</p>}>
          <MathInput
            key={`${question.id}-${submitted}`}
            value={value}
            onChange={setValue}
            placeholder="Введите ответ…"
            disabled={submitted}
          />
        </Suspense>
        {submitted && !isCorrect && (
          <div className="test-correct-answer">
            <span>Правильный ответ:</span>
            <Markdown source={mathSource(question.answers[0])} />
          </div>
        )}
      </section>

      <div className="test-nav">
        <GlassButton
          size="sm"
          icon={<ChevronLeft size={17} aria-hidden="true" />}
          onClick={() => move(-1)}
          disabled={position === 0}
          aria-label="Предыдущий вопрос"
        />
        {!submitted ? (
          <GlassButton
            material="tinted"
            className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 flex-1"
            onClick={submit}
          >
            Проверить
          </GlassButton>
        ) : (
          <GlassButton
            material="tinted"
            className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 flex-1"
            icon={<RotateCcw size={15} aria-hidden="true" />}
            onClick={retry}
          >
            Ещё раз
          </GlassButton>
        )}
        <GlassButton
          size="sm"
          icon={<ChevronRight size={17} aria-hidden="true" />}
          onClick={() => move(1)}
          disabled={position === total - 1}
          aria-label="Следующий вопрос"
        />
      </div>

      <div className="test-actions">
        <GlassButton size="sm" icon={<Shuffle size={14} aria-hidden="true" />} onClick={shuffle} disabled={submitted}>
          Перемешать
        </GlassButton>
        <GlassButton size="sm" icon={<RotateCcw size={14} aria-hidden="true" />} onClick={reset} disabled={submitted}>
          По порядку
        </GlassButton>
      </div>

      <Link className="back-link" to={backTo}>
        <ArrowLeft size={14} aria-hidden="true" />
        {backLabel}
      </Link>
    </div>
  )
}
