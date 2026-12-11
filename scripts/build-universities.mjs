// Генерация справочника вузов: client/src/data/universities.json
// Источник: открытый справочник Вузли https://vuzli.ru/api/vuzy.json
// (для некоммерческих проектов бесплатно при указании источника).
// Запуск: node scripts/build-universities.mjs
import { writeFileSync } from 'node:fs'

const SOURCE = 'https://vuzli.ru/api/vuzy.json'
const res = await fetch(SOURCE)
if (!res.ok) throw new Error(`Источник вузов недоступен: HTTP ${res.status}`)
const raw = await res.json()

const universities = raw
  .filter((u) => u?.code && u?.name)
  .map((u) => ({
    id: String(u.code),
    name: String(u.name).trim(),
    city: String(u.city ?? '').trim(),
    district: String(u.region ?? '').trim(),
  }))
  .sort((a, b) => a.name.localeCompare(b.name, 'ru'))

const out = {
  _source: 'https://vuzli.ru/api/vuzy.json (Вузли, некоммерческое использование с указанием источника)',
  _generatedAt: new Date().toISOString().slice(0, 10),
  universities,
}
writeFileSync(
  new URL('../client/src/data/universities.json', import.meta.url),
  `${JSON.stringify(out, null, 1)}\n`,
)
console.log(`universities.json: ${universities.length} вузов`)
