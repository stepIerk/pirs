/* Подписи типов публичных материалов библиотеки (общий словарь).
   Таксономия v2: учебники отдельно, подготовка к КР отдельно, прочее.
   Старое значение colloquium нормализуется в prep при чтении. */
export const TYPE_LABELS = {
  lectures: 'Лекции и конспекты',
  textbook: 'Учебники и пособия',
  prep: 'Подготовка к КР',
  kr: 'Контрольные',
  exam: 'Экзамен',
  table: 'Таблицы и формулы',
  other: 'Прочее',
}

const LEGACY_TYPE_MAP = {
  colloquium: 'prep',
}

/** Канонический тип v2 (легаси-значения сворачиваются сюда). */
export function normalizeType(type) {
  if (TYPE_LABELS[type]) return type
  return LEGACY_TYPE_MAP[type] ?? 'other'
}

export function typeLabel(type) {
  return TYPE_LABELS[normalizeType(type)]
}
