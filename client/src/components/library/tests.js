// Парсер теста (файл формата .test.md из «Очевидно»):
// ## — вопрос, всё до следующего ## — правильный ответ;
// альтернативы через ||. ## внутри блоков кода разделителями не считаются.
export function parseTests(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return []
  const tests = []
  let question = null
  let answerLines = []
  let fence = null

  const flush = () => {
    if (question == null) return
    const answer = answerLines.join('\n').trim()
    if (answer === '') {
      console.warn(`[tests] Пропущен вопрос без ответа: «${question}»`)
    } else {
      const answers = answer
        .split(/\|\|/)
        .map((item) => item.trim())
        .filter(Boolean)
      tests.push({ id: `test-${tests.length + 1}`, question, answers: answers.length ? answers : [answer] })
    }
    question = null
    answerLines = []
  }

  for (const line of raw.split(/\r?\n/)) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (fence === null) fence = marker
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null
    } else if (fence === null) {
      const match = line.match(/^##\s+(.+?)\s*$/)
      if (match) {
        flush()
        question = match[1]
        continue
      }
    }
    if (question != null) answerLines.push(line)
  }
  flush()
  return tests
}
