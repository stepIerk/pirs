import { Check, ChevronLeft, ChevronRight, FlipHorizontal, X } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { CARD_STATUS_FORGOT, CARD_STATUS_LEARNED } from '../../firebase/data'
import Markdown from './Markdown.jsx'

function StatusBadge({ status }) {
  if (!status) return null
  return (
    <span className={`flashcard-status is-${status}`}>
      {status === CARD_STATUS_LEARNED ? (
        <Check size={11} aria-hidden="true" />
      ) : (
        <X size={11} aria-hidden="true" />
      )}
      {status === CARD_STATUS_LEARNED ? 'Выучено' : 'Забыто'}
    </span>
  )
}

// Экран тренировки по карточкам (порт FlashcardDeck из «Очевидно»):
// переворот по клику, свайп-навигация приходит от владельца состояния,
// кнопки «Забыл»/«Выучил» пишут статус карточки.
export default function FlashcardDeck({
  card,
  materialLabel = null,
  status = null,
  flipped,
  motion,
  position,
  deckTotal,
  onCardClick,
  onTouchStart,
  onTouchEnd,
  onMove,
  onMark,
  markDisabled = false,
  metaActions = null,
}) {
  const markButtonsDisabled = !flipped || markDisabled || Boolean(motion)
  const statusBadge = <StatusBadge status={status} />

  return (
    <section className="cards-deck" aria-label="Карточки для повторения">
      <div className="cards-progress">
        <span style={{ width: `${deckTotal ? ((position + 1) / deckTotal) * 100 : 0}%` }} />
      </div>

      <div
        className={`flashcard-stage${motion ? ` is-moving motion-${motion.phase} dir-${motion.dir}` : ''}`}
      >
        <div
          className={`flashcard${flipped ? ' is-flipped' : ''}`}
          role="button"
          tabIndex={0}
          aria-pressed={flipped}
          aria-label={flipped ? 'Показать вопрос' : 'Показать ответ'}
          onClick={onCardClick}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          <div className="flashcard-inner">
            <div className="flashcard-face flashcard-front" aria-hidden={flipped}>
              <span className="flashcard-label">Вопрос</span>
              {materialLabel && (
                <span className="flashcard-topic" title={materialLabel}>
                  {materialLabel}
                </span>
              )}
              {card.topic && (
                <span className="flashcard-topic" title={card.topic}>
                  {card.topic}
                </span>
              )}
              {statusBadge}
              <div className="flashcard-content library-md">
                <Markdown source={card.question} />
              </div>
              <span className="flashcard-flip-hint">
                <FlipHorizontal size={13} aria-hidden="true" />
                Нажмите, чтобы увидеть ответ
              </span>
            </div>
            <div className="flashcard-face flashcard-back" aria-hidden={!flipped}>
              <span className="flashcard-label">Ответ</span>
              {materialLabel && (
                <span className="flashcard-topic" title={materialLabel}>
                  {materialLabel}
                </span>
              )}
              {card.topic && (
                <span className="flashcard-topic" title={card.topic}>
                  {card.topic}
                </span>
              )}
              {statusBadge}
              <div className="flashcard-content library-md">
                <Markdown source={card.answer} />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="cards-controls">
        <GlassButton
          size="sm"
          icon={<ChevronLeft size={17} aria-hidden="true" />}
          onClick={() => onMove(-1)}
          disabled={position === 0}
          aria-label="Предыдущая карточка"
        />
        <button
          type="button"
          className={`cards-rate-button is-forgot${status === CARD_STATUS_FORGOT ? ' is-active' : ''}`}
          onClick={() => onMark(CARD_STATUS_FORGOT)}
          disabled={markButtonsDisabled}
          aria-pressed={status === CARD_STATUS_FORGOT}
          title={!flipped ? 'Сначала переверните карточку' : undefined}
        >
          <X size={16} aria-hidden="true" />
          Забыл
        </button>
        <button
          type="button"
          className={`cards-rate-button is-learned${status === CARD_STATUS_LEARNED ? ' is-active' : ''}`}
          onClick={() => onMark(CARD_STATUS_LEARNED)}
          disabled={markButtonsDisabled}
          aria-pressed={status === CARD_STATUS_LEARNED}
          title={!flipped ? 'Сначала переверните карточку' : undefined}
        >
          <Check size={16} aria-hidden="true" />
          Выучил
        </button>
        <GlassButton
          size="sm"
          icon={<ChevronRight size={17} aria-hidden="true" />}
          onClick={() => onMove(1)}
          disabled={position === deckTotal - 1}
          aria-label="Следующая карточка"
        />
      </div>

      <div className="cards-meta">
        <span className="cards-counter">
          {position + 1} / {deckTotal}
        </span>
        {metaActions && <div className="cards-meta-actions">{metaActions}</div>}
      </div>

      <p className="cards-hint">
        Отвечайте вслух, затем нажимайте на карточку, чтобы перевернуть её и оценить себя.{' '}
        <kbd>Пробел</kbd> — переворот, <kbd>1</kbd> — забыл, <kbd>2</kbd> — выучил, <kbd>←</kbd>
        <kbd>→</kbd> — навигация, на телефоне — свайп.
      </p>
    </section>
  )
}
