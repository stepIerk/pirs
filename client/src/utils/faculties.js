import facultiesData from '../data/faculties.json'

/**
 * Факультеты для выбора при создании группы.
 * Пока справочник есть только для четырёх вузов (МГУ, МГТУ, СПбГУ, НИУ ВШЭ);
 * для остальных вуз факультет вводится свободным текстом.
 * Ключ — id вуза из data/universities.json.
 */
export function facultiesForUniversity(universityId) {
  if (!universityId) return []
  return facultiesData.universities?.[universityId] ?? []
}

export function facultyByNameOrShort(universityId, value) {
  if (!value) return null
  return facultiesForUniversity(universityId)
    .find((f) => f.name === value || f.short === value) ?? null
}
