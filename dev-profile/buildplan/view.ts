import { clean, label, phaseDone, planPath, recordId, type Plan } from './plan.ts'

const esc = '\x1b'
const color = (code: string, text: string) => esc + '[' + code + 'm' + text + esc + '[0m'
const select = (s: string) => color('1;38;5;230;48;5;237', s)
const soft = (s: string) => color('38;5;245', s)
const green = (s: string) => color('38;5;114', s)
const gold = (s: string) => color('1;38;5;222', s)
const width = Bun.stringWidth
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export const glyphs = (s: string) => Array.from(graphemes.segment(s), (g) => g.segment)

function fit(s: string, columns: number) {
  if (columns < 1) return ''
  if (width(s) <= columns) return s
  let result = ''
  for (const ch of glyphs(s)) {
    if (width(result) + width(ch) >= columns) break
    result += ch
  }
  return result + '…'
}

function wrap(text: string, columns: number) {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    if (line && width(line) + 1 + width(word) > columns) {
      lines.push(line)
      line = ''
    }
    if (width(word) <= columns) line += (line ? ' ' : '') + word
    else
      for (const ch of glyphs(word)) {
        if (width(line) + width(ch) > columns) {
          lines.push(line)
          line = ''
        }
        line += ch
      }
  }
  lines.push(line)
  return lines
}

export function items(plan: Plan) {
  let number = 0
  return plan.phases.flatMap((phase, i) => {
    const done = phase.steps.filter((s) => s.done).length
    return [
      {
        id: String(i + 1),
        text: clean(phase.title),
        done: phaseDone(phase),
        number: i + 1,
        detail: '',
        count: done + '/' + phase.steps.length,
      },
      ...phase.steps.map((s, j) => ({
        id: i + 1 + '.' + (j + 1),
        text: clean(s.text),
        done: s.done,
        count: '',
        number: ++number,
        detail: clean(s.detail ?? ''),
      })),
    ]
  })
}

export function progress(plan: Plan) {
  const phases = plan.phases.length
  const complete = plan.phases.filter(phaseDone).length
  const steps = plan.phases.flatMap((p) => p.steps)
  const checked = steps.filter((s) => s.done).length
  const status =
    phases && complete === phases ? 'Complete' : checked || complete ? 'In progress' : 'Not started'
  const summary = `${complete} of ${phases} phases  ·  ${checked} of ${steps.length} steps`
  return { phases, complete, checked, total: steps.length, status, summary }
}

// Report checklist progress to Rex. Do not put task descriptions in terminal metadata.
export function statusReport(plan: Plan) {
  const p = progress(plan)
  const state = p.status === 'Complete' ? 'done' : p.status === 'Not started' ? 'idle' : 'working'
  const refs = Buffer.from(
    JSON.stringify({
      plan: planPath(plan.name),
      name: plan.name,
      phases: p.phases,
      completed: p.complete,
      steps: p.total,
      checked: p.checked,
    }),
  ).toString('base64url')
  const encode = (s: string) => Buffer.from(s).toString('base64').replace(/=+$/, '')
  const msg = p.status + ' · ' + p.summary + ' :: refs=' + refs + ' :: seq=' + (plan.revision ?? 1)
  const title = fit(clean(label(plan)), 32) + ' · Build plan'
  return (
    esc +
    ']7501;state=' +
    state +
    ':id=' +
    recordId(plan.name) +
    ':app=block:title=' +
    encode(title) +
    ':msg=' +
    encode(msg) +
    esc +
    '\\'
  )
}

export type Prompt = { label: string; value: string; cursor: number }
export type Screen = {
  columns: number
  rows: number
  selected: number
  offset: number
  prompt?: Prompt
  message?: string
  expanded?: boolean
  help?: boolean
  scroll?: number
}
function promptLine(prompt: Prompt, cols: number) {
  const chars = glyphs(cleanInput(prompt.value))
  const left = chars.slice(0, prompt.cursor)
  const right = chars.slice(prompt.cursor)
  const head = fit(prompt.label, Math.floor(cols / 2)) + ' '
  const caret = right.shift() ?? ' '
  while (left.length && width(left.join('')) > cols - width(head) - width(caret)) left.shift()
  return (
    gold(head) +
    left.join('') +
    color('7', caret) +
    fit(right.join(''), cols - width(head) - width(left.join('')) - width(caret))
  )
}
const cleanInput = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
const pad = (n: number) => String(n).padStart(2, '0')
const fill = (n: number) => ' '.repeat(Math.max(0, n))

export function render(plan: Plan, screen: Screen) {
  const rows = Math.max(1, screen.rows)
  const cols = Math.max(1, screen.columns - 2)
  const p = progress(plan)
  const count = p.checked + (cols >= 22 ? ' / ' : '/') + p.total
  if (cols < 10 || rows < 4) return { lines: [fit(count, cols)], offset: 0 }
  const title = fit(clean(label(plan)).toUpperCase().replace(/ · /g, ' / '), cols - width(count) - 1)
  const head = [gold(title) + fill(cols - width(count) - width(title)) + green(count)]
  const divider = soft('─'.repeat(cols))
  if (rows >= 8) head.push(color('1', fit(clean(plan.subtitle || 'Build plan'), cols)), divider)
  if (rows >= 13 && plan.note) head.push(soft(fit(clean(plan.note), cols)))
  const footer: string[] = []
  if (screen.prompt) {
    footer.push(promptLine(screen.prompt, cols))
    if (rows >= 10) footer.push(soft(fit('Enter Save   Esc Cancel', cols)))
  } else if (screen.message) {
    footer.push(
      ...wrap(clean(screen.message), cols)
        .slice(0, rows > 10 ? 3 : 1)
        .map(gold),
    )
  } else {
    const hint = screen.help
      ? '? Back   q Close'
      : cols >= 46
        ? '↑↓ Move   Enter Details   g/G Ends   ?   q Close'
        : cols >= 29
          ? '↑↓  Enter Details  ? Help  q'
          : '↕ Enter  ?  q'
    footer.push(soft(fit(hint, cols)))
  }
  if (rows >= 8) footer.unshift(divider)
  const room = Math.max(1, rows - head.length - footer.length)
  const body: string[] = []
  let at = 0,
    end = 0
  if (screen.help) {
    const keys = [
      '↑↓ or j/k   Move',
      'Enter   Details',
      'PgUp/Dn   Scroll',
      'g / G   Top / End',
      'n   Next open step',
      ...(plan.markdown
        ? ['Linked Markdown', 'Edit the source file']
        : ['Space   Check / undo', 'p   Add phase', 's   Add step', 'e   Edit title']),
      'Esc   Back',
      'q   Close this pane',
      '',
      'Plan   ' + clean(plan.name),
    ]
    if (plan.markdown) keys.push(clean(plan.markdown))
    if (plan.note) keys.push(clean(plan.note))
    for (const key of keys) body.push(...wrap(key, cols))
  } else {
    for (const [index, row] of items(plan).entries()) {
      const selected = index === screen.selected
      if (row.count && index > 0 && room > 7) body.push('')
      if (selected) at = body.length
      const prefix = row.count
        ? pad(row.number) + '  '
        : ' ' + (row.done ? '✓' : '○') + '  ' + pad(row.number) + '  '
      const line = fit(prefix + row.text, cols)
      if (selected) body.push(select(line + fill(cols - width(line))))
      else if (row.count) body.push(gold(line))
      else body.push(' ' + (row.done ? green('✓') : soft('○')) + line.slice(2))
      if (selected && screen.expanded) {
        const info = [
          width(prefix + row.text) > cols ? row.text : '',
          row.detail || (row.count ? row.count + ' steps' : row.done ? 'Complete' : 'Open'),
        ].filter(Boolean)
        const indent = fill(cols >= 25 ? 5 : 2)
        for (const text of info)
          for (const l of wrap(text, cols - indent.length))
            body.push(indent + color('38;5;252', fit(l, cols - indent.length)))
      }
      if (selected) end = body.length
    }
    if (!body.length) body.push(...wrap('Press p to add the first phase.', cols))
  }
  const max = Math.max(0, body.length - room)
  let offset = Math.min(Math.max(0, screen.offset), max)
  if (screen.help) offset = Math.min(screen.scroll ?? 0, max)
  else if (end - at > room) offset = Math.min(at + (screen.scroll ?? 0), end - room)
  else if (at < offset) offset = at
  else if (end > offset + room) offset = end - room
  const visible = body.slice(offset, offset + room)
  while (visible.length < room) visible.push('')
  return { lines: [...head, ...visible, ...footer].map((l) => ' ' + l), offset }
}
