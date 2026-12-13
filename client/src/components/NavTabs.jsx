import { GlassLens } from '@/components/liquid-glass/glass-lens'

/**
 * Нижний таб-бар на своей разметке + GlassLens из Liquid Glass UI:
 * иконка над подписью, линза путешествует между вкладками и при
 * нажатии открывается из точки касания. Стили — .nav-tabs в tab-bar.css.
 * items: { value, label (ReactNode), icon (ReactNode) }[]
 */
export default function NavTabs({ items, value, onChange, ariaLabel }) {
  return (
    <div role="tablist" aria-label={ariaLabel} className="nav-tabs">
      <GlassLens value={value} />
      {items.map((item) => {
        const selected = item.value === value
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={selected}
            className={`nav-tab${selected ? ' nav-tab-active' : ''}`}
            onClick={() => onChange(item.value)}
          >
            {selected && <span data-glass-highlight aria-hidden="true" className="nav-tab-highlight" />}
            <span className="nav-tab-content">
              {item.icon}
              <span className="nav-tab-label">{item.label}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}
