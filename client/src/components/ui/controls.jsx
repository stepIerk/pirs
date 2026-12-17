/* Свои лёгкие контролы вместо Liquid Glass (GlassButton/GlassInput/GlassSelect/GlassSearch).
   Стили — в src/css/controls.css. Контракты специально близкие к прежним, чтобы
   замена в местах использования была механической:
   - Btn: icon после текста (как было по умолчанию у GlassButton), variant вместо
     material+цветных классов, size sm|md|lg|xl, iconOnly для квадратных кнопок.
     Async onClick держится pending (кнопка disabled), как у UI SDK Button.
   - PillInput/PillSelect: onChange получает строку (как onValueChange у кита). */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'

const Cross = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" aria-hidden="true">
    <path d="M7 7l10 10M17 7 7 17" />
  </svg>
)

export function Btn({
  children,
  icon,
  iconPosition = 'end',
  variant,
  size = 'md',
  iconOnly = false,
  className = '',
  type = 'button',
  onClick,
  disabled,
  ...rest
}) {
  const [pending, setPending] = useState(false)
  const classes = `btn btn-${size}${variant ? ` btn-${variant}` : ''}${iconOnly ? ' btn-icon' : ''}${className ? ` ${className}` : ''}`
  const handleClick = (e) => {
    if (disabled || pending) return
    const result = onClick?.(e)
    if (result && typeof result.then === 'function') {
      setPending(true)
      result.finally(() => setPending(false))
    }
  }
  return (
    <button type={type} className={classes} disabled={disabled || pending} onClick={handleClick} {...rest}>
      {icon && iconPosition === 'start' && icon}
      {children}
      {icon && iconPosition !== 'start' && icon}
    </button>
  )
}

/** Текстовое поле в pill-обёртке. onChange(string); start — иконка слева,
    clearable — кнопка очистки × при непустом тексте (как droplet у GlassInput). */
export function PillInput({
  start,
  clearable = true,
  onChange,
  value,
  defaultValue,
  className = '',
  inputClassName = '',
  disabled,
  readOnly,
  inputRef: inputRefProp,
  ...rest
}) {
  const ownRef = useRef(null)
  const inputRef = inputRefProp ?? ownRef
  const [typed, setTyped] = useState(() => (defaultValue ?? '') !== '')
  const filled = value !== undefined ? value !== '' : typed
  const emit = (next) => {
    onChange?.(next)
    if (value === undefined) setTyped(next !== '')
  }
  const clear = () => {
    emit('')
    inputRef.current?.focus()
  }
  return (
    <span className={`pill-input${className ? ` ${className}` : ''}`}>
      {start && <span className="pill-input-start">{start}</span>}
      <input
        ref={inputRef}
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        readOnly={readOnly}
        onChange={(e) => emit(e.target.value)}
        className={inputClassName || undefined}
        {...rest}
      />
      {clearable && filled && !disabled && !readOnly && (
        <button type="button" className="pill-input-clear" aria-label="Очистить" onClick={clear}>
          <Cross />
        </button>
      )}
    </span>
  )
}

/** Селект в pill-обёртке на нативном <select>. DOM сохраняет форму кита:
    div > label + span > select, поэтому работают прежние классы-обёртки
    (w-full, w-44, [&>label]:sr-only). onChange(string). */
export function PillSelect({
  label,
  options,
  value,
  defaultValue,
  onChange,
  placeholder,
  disabled,
  name,
  id,
  className = '',
}) {
  const autoId = useId()
  const selectId = id ?? autoId
  const controlled = value !== undefined
  const hasEmpty = options.some((o) => o.value === '')
  return (
    <div className={`pill-select-wrap${className ? ` ${className}` : ''}`}>
      {label !== undefined && (
        <label className="pill-select-label" htmlFor={selectId}>{label}</label>
      )}
      <div className="pill-select">
        <select
          id={selectId}
          name={name}
          disabled={disabled}
          {...(controlled ? { value: value ?? '' } : { defaultValue: defaultValue ?? '' })}
          onChange={(e) => onChange?.(e.target.value)}
        >
          {placeholder && !hasEmpty && (
            <option value="" disabled hidden>{placeholder}</option>
          )}
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>
          ))}
        </select>
        <ChevronDown className="pill-select-chevron" aria-hidden="true" />
      </div>
    </div>
  )
}

/* Поиск с выдвижным списком вариантов (замена единственного GlassSearch — поиск вуза).
   items: { value, label, description?, keywords? }[]; onPick(item) — выбор;
   после выбора поле очищается, как у кита. */
const fold = (text) =>
  String(text).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()

function rankItem(item, typed) {
  if (!typed) return 1
  const label = fold(item.label)
  if (label.startsWith(typed)) return 5
  if (label.split(/[\s\-_./]+/).some((w) => w.startsWith(typed))) return 4
  if (label.includes(typed)) return 3
  const extra = [item.description, ...(item.keywords ?? [])]
  if (extra.some((x) => x && fold(x).includes(typed))) return 2
  return 0
}

export function PillCombobox({ label, placeholder, items, onPick, empty = 'Ничего не найдено', className = '' }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const rootRef = useRef(null)
  const inputRef = useRef(null)

  const results = useMemo(() => {
    const typed = fold(query.trim())
    if (!typed) return []
    return items
      .map((item) => ({ item, score: rankItem(item, typed) }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ item }) => item)
  }, [items, query])

  const shown = open && query.trim() !== ''

  useEffect(() => {
    if (!shown) return undefined
    const onDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [shown])

  const pick = (item) => {
    onPick?.(item)
    setQuery('')
    setOpen(false)
    setHighlight(0)
    inputRef.current?.focus()
  }

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' && results.length) {
      e.preventDefault()
      setOpen(true)
      setHighlight((h) => (h + 1) % results.length)
    } else if (e.key === 'ArrowUp' && results.length) {
      e.preventDefault()
      setHighlight((h) => (h - 1 + results.length) % results.length)
    } else if (e.key === 'Enter' && shown && results[highlight]) {
      e.preventDefault()
      pick(results[highlight])
    } else if (e.key === 'Escape' && shown) {
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} className={`pill-search${className ? ` ${className}` : ''}`}>
      <PillInput
        start={<Search />}
        aria-label={label}
        placeholder={placeholder}
        value={query}
        onChange={(v) => { setQuery(v); setOpen(true); setHighlight(0) }}
        onKeyDown={onKeyDown}
        onFocus={() => setOpen(true)}
        inputRef={inputRef}
      />
      {shown && (
        <div className="pill-search-panel" role="listbox" aria-label={label}>
          {results.length === 0 && <div className="pill-search-empty">{empty}</div>}
          {results.map((item, i) => (
            <button
              key={item.value}
              type="button"
              role="option"
              aria-selected={i === highlight}
              className={`pill-search-row${i === highlight ? ' is-highlighted' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); pick(item) }}
              onMouseEnter={() => setHighlight(i)}
            >
              <span style={{ minWidth: 0 }}>
                <span className="pill-search-row-label">{item.label}</span>
                {item.description && <span className="pill-search-row-desc">{item.description}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
