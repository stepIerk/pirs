export function parseCards(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return []
  const cards = []
  let question = null
  let answerLines = []
  let fence = null
  let currentTopic = null

  const flush = () => {
    if (question == null) return
    const answer = answerLines.join('\n').trim()
    if (answer === '') {
      console.warn(`[cards] Пропущена карточка без ответа: «${question}»`)
    } else {
      cards.push({ id: `card-${cards.length + 1}`, question, answer, topic: currentTopic })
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
      const topicMatch = line.match(/^#\s+(.+?)\s*$/)
      if (topicMatch) {
        flush()
        currentTopic = topicMatch[1]
        continue
      }
      const questionMatch = line.match(/^##\s+(.+?)\s*$/)
      if (questionMatch) {
        flush()
        question = questionMatch[1]
        continue
      }
    }
    if (question != null) answerLines.push(line)
  }
  flush()
  return cards
}

export function shuffledOrder(length) {
  const order = Array.from({ length }, (_, index) => index)
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return order
}

function shuffled(list) {
  const copy = [...list]
  return shuffledOrder(copy.length).map((index) => copy[index])
}

export function groupCardsByTopic(cards) {
  const groups = []
  const byName = new Map()
  cards.forEach((card, index) => {
    const name = card?.topic
    if (name == null || name === '') return
    let group = byName.get(name)
    if (!group) {
      group = { name, indices: [] }
      byName.set(name, group)
      groups.push(group)
    }
    group.indices.push(index)
  })
  return groups
}

export function buildTicket(cards, count) {
  const total = cards.length
  if (total === 0) return []
  const parsed = Math.floor(Number(count))
  const n = Math.min(Math.max(Number.isFinite(parsed) && parsed >= 1 ? parsed : 1, 1), total)

  const groups = groupCardsByTopic(cards).map((group) => shuffled(group.indices))
  if (groups.length === 0) return shuffledOrder(total).slice(0, n)

  const topicCount = groups.length
  const base = Math.floor(n / topicCount)
  const rem = n % topicCount
  const boostedTopics = new Set(shuffledOrder(topicCount).slice(0, rem))

  const picked = []
  const leftover = []
  groups.forEach((group, index) => {
    const quota = base + (boostedTopics.has(index) ? 1 : 0)
    const take = group.slice(0, Math.min(quota, group.length))
    picked.push(...take)
    leftover.push(...group.slice(take.length))
  })

  const missing = n - picked.length
  if (missing > 0 && leftover.length > 0) {
    picked.push(...shuffled(leftover).slice(0, missing))
  }

  return shuffled(picked)
}
