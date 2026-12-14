function topLevelOperators(expr) {
  let depth = 0
  let out = ''
  for (const ch of expr) {
    if (ch === '(' || ch === '{') depth += 1
    else if (ch === ')' || ch === '}') depth -= 1
    else if (depth === 0 && '+-*/'.includes(ch)) out += ch
  }
  return out
}

function extractBrace(str, start) {
  if (str[start] !== '{') return null
  let depth = 0
  for (let i = start; i < str.length; i += 1) {
    if (str[i] === '{') depth += 1
    else if (str[i] === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return null
}

function convertFrac(str) {
  let result = ''
  let i = 0
  while (i < str.length) {
    const fracIndex = str.indexOf('\\frac', i)
    if (fracIndex === -1 || fracIndex !== i) {
      const next = fracIndex === -1 ? str.length : fracIndex
      result += str.slice(i, next)
      i = next
      if (i >= str.length) break
    }
    let j = i + '\\frac'.length
    while (j < str.length && /\s/.test(str[j])) j += 1
    const firstStart = j
    const firstEnd = extractBrace(str, firstStart)
    if (firstEnd == null) {
      result += str.slice(i, i + 1)
      i += 1
      continue
    }
    j = firstEnd + 1
    while (j < str.length && /\s/.test(str[j])) j += 1
    const secondStart = j
    const secondEnd = extractBrace(str, secondStart)
    if (secondEnd == null) {
      result += str.slice(i, firstEnd + 1)
      i = firstEnd + 1
      continue
    }
    const numerator = convertFrac(str.slice(firstStart + 1, firstEnd))
    const denominator = convertFrac(str.slice(secondStart + 1, secondEnd))
    const wrap = (expr) => topLevelOperators(expr).length > 0 ? `(${expr})` : expr
    result += `${wrap(numerator)}/${wrap(denominator)}`
    i = secondEnd + 1
  }
  return result
}

function stripOuterParens(s) {
  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0
    let ok = true
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') depth++
      else if (s[i] === ')') {
        depth--
        if (depth === 0 && i !== s.length - 1) {
          ok = false
          break
        }
      }
    }
    if (!ok) break
    s = s.slice(1, -1)
  }
  return s
}

function stripFunctionParens(s) {
  const fns = ['arcsin', 'arccos', 'arctg', 'arcctg', 'sin', 'cos', 'tg', 'ctg',
    'ln', 'log', 'sh', 'ch', 'th', 'cth', 'sqrt']
  for (const fn of fns) {
    const re = new RegExp(`(${fn})\\(`, 'g')
    let result = ''
    let last = 0
    let m
    while ((m = re.exec(s))) {
      const start = m.index + m[1].length
      let depth = 0
      let end = -1
      for (let i = start; i < s.length; i++) {
        if (s[i] === '(') depth++
        else if (s[i] === ')') {
          depth--
          if (depth === 0) {
            end = i
            break
          }
        }
      }
      if (end === -1) continue
      const inside = s.slice(start + 1, end)
      const hasTopLevelOp = /[+-]/.test(topLevelOperators(inside))
      const hasTopLevelParen = /[()]/.test(inside.replace(/\([^()]*\)/g, ''))
      if (!hasTopLevelOp && !hasTopLevelParen) {
        result += s.slice(last, start) + inside
        last = end + 1
        re.lastIndex = end + 1
      }
    }
    if (last > 0) s = result + s.slice(last)
  }
  return s
}

export function normalizeMath(value) {
  if (typeof value !== 'string') return ''
  let s = value.trim()

  s = s.replace(/^\$\$|\$\$$/g, '').replace(/^\$|\$$/g, '')
  s = s.replace(/^\\\(|\\\)$/g, '').replace(/^\\\[|\\\]$/g, '').trim()

  s = s.replace(/\\placeholder\s*\{[^{}]*\}/g, '')
  s = s.replace(/\\placeholder\b/g, '')
  s = s.replace(/\\(v|h)?phantom\s*\{[^{}]*\}/g, '')

  s = s.replace(/\\exponentialE\b/g, 'e')
  s = s.replace(/\\imaginaryI\b/g, 'i')
  s = s.replace(/\\differentialD\b/g, 'd')

  s = s.replace(/\\[dt]frac\b/g, '\\frac')

  let prev;
  do {
    prev = s;
    s = s.replace(/\\operatorname\*?\s*\{([^{}]*)\}/g, '$1');
    s = s.replace(/\\mathrm\s*\{([^{}]*)\}/g, '$1');
    s = s.replace(/\\mathit\s*\{([^{}]*)\}/g, '$1');
    s = s.replace(/\\mathbf\s*\{([^{}]*)\}/g, '$1');
    s = s.replace(/\\text(rm|bf|it)?\s*\{([^{}]*)\}/g, '$2');
  } while (s !== prev)

  s = s.replace(/\\[lr]?left\b/g, '')
  s = s.replace(/\\[lr]?right\b/g, '')
  s = s.replace(/\\mleft\b/g, '').replace(/\\mright\b/g, '')
  s = s.replace(/\\middle\b/g, '')
  s = s.replace(/\\(bigl|bigr|Bigl|Bigr|biggl|biggr|Biggl|Biggr|big|Big|bigg|Bigg)\b/g, '')

  s = s.replace(/\\[lr]?vert\b/g, '|')
  s = s.replace(/\\[lr]?Vert\b/g, '||')
  s = s.replace(/\\mid\b/g, '|')

  s = s.replace(/\\(displaystyle|textstyle|scriptstyle|scriptscriptstyle)\b/g, '')
  s = s.replace(/\\(quad|qquad|enspace|thinspace|medspace|thickspace)\b/g, '')
  s = s.replace(/\\[,;:! ]/g, '')
  s = s.replace(/\\(limits|nolimits)\b/g, '')

  s = s.replace(/\\sin\s*\^\s*\{?\s*-\s*1\s*\}?/g, '\\arcsin')
  s = s.replace(/\\cos\s*\^\s*\{?\s*-\s*1\s*\}?/g, '\\arccos')
  s = s.replace(/\\tan\s*\^\s*\{?\s*-\s*1\s*\}?/g, '\\arctan')
  s = s.replace(/\\cot\s*\^\s*\{?\s*-\s*1\s*\}?/g, '\\arccot')

  s = s.replace(/\bsinh/g, 'sh')
  s = s.replace(/\bcosh/g, 'ch')
  s = s.replace(/\btanh/g, 'th')
  s = s.replace(/\bcoth/g, 'cth')
  s = s.replace(/\barccot/g, 'arcctg')
  s = s.replace(/\barctan/g, 'arctg')
  s = s.replace(/\btan/g, 'tg')
  s = s.replace(/\bcot/g, 'ctg')

  s = convertFrac(s)

  s = s.replace(/\\cdot\b/g, '')
  s = s.replace(/\\times\b/g, '*')
  s = s.replace(/\\div\b/g, '/')
  s = s.replace(/\\pm\b/g, '±')
  s = s.replace(/\\mp\b/g, '∓')

  s = s.replace(/\{/g, '(').replace(/\}/g, ')')

  s = s.replace(/\s+/g, '').toLowerCase()

  s = s.replace(/\\/g, '')

  s = stripOuterParens(s)

  s = stripFunctionParens(s)

  return s
}

export function isMathAnswerCorrect(input, accepted) {
  const normalizedInput = normalizeMath(input)
  if (normalizedInput === '') return false
  const list = Array.isArray(accepted) ? accepted : [accepted]
  return list.some((answer) => normalizeMath(answer) === normalizedInput)
}
