import { MathfieldElement } from 'mathlive'
import { useEffect, useRef, useState } from 'react'
import 'mathlive'
import 'mathlive/fonts.css'
import Markdown from './Markdown.jsx'

if (!customElements.get('math-field')) {
  customElements.define('math-field', MathfieldElement)
}

MathfieldElement.inlineShortcuts = {
  ...(MathfieldElement.inlineShortcuts ?? {}),
  tg: '\\operatorname{tg}',
  ctg: '\\operatorname{ctg}',
  arctg: '\\operatorname{arctg}',
  arcctg: '\\operatorname{arcctg}',
  sh: '\\operatorname{sh}',
  ch: '\\operatorname{ch}',
  th: '\\operatorname{th}',
  cth: '\\operatorname{cth}',
}

const PAGES = [
  [
    { label: 'x', snippet: 'x' },
    { label: 'y', snippet: 'y' },
    { label: 'a', snippet: 'a' },
    { label: 'n', snippet: 'n' },
    { label: 't', snippet: 't' },
    { label: 'π', snippet: '\\pi' },
    { label: 'e', snippet: 'e' },
    { label: '±', snippet: '±' },
    { label: '+', snippet: '+' },
    { label: '−', snippet: '-' },
    { label: '·', snippet: '\\cdot ' },
    { label: '×', snippet: '\\times ' },
    { label: '/', snippet: '/' },
    { label: '^', snippet: '^{#0}' },
    { label: '()', snippet: '\\left(#0\\right)' },
    { label: '|·|', snippet: '\\left|#0\\right|' },
    { label: '+C', snippet: '+C' },
  ],
  [
    { label: '√', snippet: '\\sqrt{#0}' },
    { label: 'frac', snippet: '\\frac{#0}{#?}' },
    { label: 'ln', snippet: '\\ln(#0)' },
    { label: 'log', snippet: '\\log(#0)' },
    { label: 'sin', snippet: '\\sin(#0)' },
    { label: 'cos', snippet: '\\cos(#0)' },
    { label: 'tg', snippet: '\\operatorname{tg}(#0)' },
    { label: 'ctg', snippet: '\\operatorname{ctg}(#0)' },
    { label: 'arcsin', snippet: '\\arcsin(#0)' },
    { label: 'arctg', snippet: '\\operatorname{arctg}(#0)' },
    { label: 'sh', snippet: '\\operatorname{sh}(#0)' },
    { label: 'ch', snippet: '\\operatorname{ch}(#0)' },
    { label: 'th', snippet: '\\operatorname{th}(#0)' },
    { label: 'cth', snippet: '\\operatorname{cth}(#0)' },
  ],
]

export default function MathInput({ value, onChange, placeholder, disabled }) {
  const ref = useRef(null)
  const [page, setPage] = useState(0)

  const insert = (snippet) => {
    if (disabled) return
    const element = ref.current
    if (!element) return
    try {
      element.insert(snippet, { selectionMode: 'placeholder', format: 'latex' })
    } catch {
      try {
        element.executeCommand(['insert', snippet])
        element.executeCommand('moveToNextPlaceholder')
      } catch {
        // fallback: no-op
      }
    }
    element.focus()
  }

  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (document.activeElement !== element && value !== element.value) {
      element.value = value ?? ''
    }
  }, [value])

  useEffect(() => {
    const element = ref.current
    if (!element) return
    element.readOnly = Boolean(disabled)
    element.mathVirtualKeyboardPolicy = disabled ? 'manual' : 'auto'
    if (disabled) element.blur()
  }, [disabled])

  return (
    <div className="math-input">
      <div className="math-input-toolbar" role="toolbar" aria-label="Математическая клавиатура">
        <div className="math-input-pages">
          {PAGES.map((_, index) => (
            <button
              key={index}
              type="button"
              className={`math-page-button${page === index ? ' is-active' : ''}`}
              onClick={() => setPage(index)}
              disabled={disabled}
              aria-label={`Страница ${index + 1}`}
            >
              {index + 1}
            </button>
          ))}
        </div>
        <div className="math-input-keys">
          {PAGES[page].map((button) => (
            <button
              key={button.label}
              type="button"
              className="math-key"
              onClick={() => insert(button.snippet)}
              disabled={disabled}
            >
              {button.label}
            </button>
          ))}
        </div>
      </div>
      <math-field
        ref={ref}
        className="math-field"
        onInput={(event) => {
          if (typeof onChange === 'function') onChange(event.target.value)
        }}
        aria-label={placeholder ?? 'Введите ответ'}
      />
      {value.trim() !== '' && (
        <div className="math-input-preview" aria-live="polite">
          <Markdown source={`$${value}$`} />
        </div>
      )}
    </div>
  )
}
