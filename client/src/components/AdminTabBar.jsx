import { SegmentedControl } from 'glisse'

const TABS = [
  { value: 'template', label: 'Шаблон' },
  { value: 'date', label: 'Дата' },
  { value: 'attendance', label: 'Отметки' },
  { value: 'group', label: 'Группа' },
]

/**
 * Нижний переключатель разделов админки — Glisse SegmentedControl
 * (стеклянная пилюля с «линзой» выбора) в фиксированной обёртке таба-бара.
 */
function AdminTabBar({ tab, onChange }) {
  return (
    <div className="tab-bar-wrap admin-tab-wrap">
      <SegmentedControl
        aria-label="Разделы админ-панели"
        items={TABS}
        value={tab}
        onValueChange={onChange}
      />
    </div>
  )
}

export default AdminTabBar
