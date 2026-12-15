import { clean, label, recordId } from '../buildplan/plan.ts'
import { glyphs, render, type Screen } from '../buildplan/view.ts'
import { subject, type Summary, type Snapshot } from './model.ts'
import { host } from './context.ts'
const width = Bun.stringWidth
const color = (code: string, s: string) => '\x1b[' + code + 'm' + s + '\x1b[0m'
const gold = (s: string) => color('1;38;5;222', s)
const dim = (s: string) => color('38;5;245', s)
const green = (s: string) => color('38;5;114', s)
const highlight = (s: string) => color('1;38;5;230;48;5;237', s)
const fill = (n: number) => ' '.repeat(Math.max(0, n))
function fit(s: string, w: number) {
  if (w < 1) return ''
  if (width(s) <= w) return s
  let text = ''
  for (const ch of glyphs(s)) {
    if (width(text + ch) >= w) break
    text += ch
  }
  return text + '…'
}
export type Mode = 'focus' | 'list' | 'detail'
export function collapsed(v?: Snapshot) {
  return !v?.plan || subject(v.plan).complete
}
function summary(s: Summary, w: number, active: boolean) {
  const mark = s.complete ? '✓' : s.handoff ? '↗' : '○'
  const title = fit(clean(s.title), w - 3)
  if (w < 4) return fit(mark, w)
  if (active) return highlight(' ' + mark + ' ' + title + fill(w - width(title) - 3))
  return ' ' + (s.complete ? green(mark) : gold(mark)) + ' ' + (s.complete ? dim(title) : title)
}
export function frame(v: Snapshot | undefined, online: boolean, mode: Mode, pick: number, s: Screen) {
  const w = Math.max(1, s.columns - 2),
    h = Math.max(1, s.rows)
  const plan = v?.plan
  const detail = mode === 'detail'
  const list = mode === 'list' || (collapsed(v) && !detail)
  const status = online ? host() : v ? 'Offline' : 'Connecting'
  const code = fit(status, w)
  const heading = fit(mode === 'list' ? 'PLANS' : detail ? 'DETAILS' : 'SESSION', w - width(code) - 1)
  const divider = dim('─'.repeat(w))
  const lines = [gold(heading) + fill(w - width(code + heading)) + (online ? dim(code) : gold(code)), divider]
  const page = v?.ended && plan ? [subject(plan)] : (v?.recent ?? [])
  if (!online && v && h > 10) lines.push(gold(fit('Last update · Read only', w)))
  if (!list && plan) {
    const other = page.filter((r) => r.name !== plan.name)
    if (h >= 16 && !detail) {
      const take = Math.min(3, Math.floor((h - 12) / 2))
      const recent = other.slice(0, take)
      for (const row of recent.reverse()) lines.push(summary(row, w, false))
      const more = v?.ended ? 0 : (v?.total ?? 0) - 1 - recent.length
      if (more > 0) lines.push(dim(fit(' +' + more + ' earlier   b Browse', w)))
      if (other.length) lines.push('')
    }
    if (w >= 10 && h - lines.length >= 5) {
      const linked = plan.linked
      const displayed = {
        ...plan,
        markdown: linked,
        subtitle: plan.handoff
          ? 'Deep handoff'
          : plan.temporary
            ? 'Quick plan'
            : linked
              ? 'Linked plan'
              : 'Build plan',
      }
      const body = render(displayed, { ...s, rows: h - lines.length })
      if (!s.message && !s.prompt && !s.help)
        body.lines[body.lines.length - 1] =
          ' ' +
          dim(
            fit(
              detail
                ? 'Esc Back   ↑↓   Enter Details   q Close'
                : w >= 35
                  ? '↑↓  Enter  Space ✓  b Plans  ?  q'
                  : '↑↓  Enter  b Plans  ?  q',
              w,
            ),
          )
      if (s.help && body.lines.length > 5) body.lines[1] = ' ' + gold(fit('b  Session plans   Esc  Back', w))
      return { lines: [...lines.map((l) => ' ' + l), ...body.lines].slice(0, h), offset: body.offset }
    }
    lines.push(fit(clean(label(plan)), w))
  } else if (!v) {
    lines.push('', dim(fit('Waiting for Hive…', w)))
  } else if (!page.length) {
    if (!v.ended) lines.push(dim(fit('Ready for the next request', w)))
  } else if (mode === 'focus' && plan) {
    const limit = Math.max(1, Math.min(4, h - lines.length - 3))
    const recent = [subject(plan), ...page.filter((s) => s.name !== plan.name)].slice(0, limit)
    for (const row of recent) lines.push(summary(row, w, false))
    const more = v.ended ? 0 : v.total - recent.length
    if (more > 0) lines.push(dim(fit(' +' + more + ' earlier   b Browse', w)))
  } else {
    const room = Math.max(1, h - lines.length - 3)
    const start = Math.max(0, Math.min(pick - room + 1, page.length - room))
    if (!v.ended && (v.total > room || v.offset))
      lines.push(dim(fit(' ' + (v.offset + pick + 1) + ' / ' + v.total + '  ·  ← → pages', w)))
    for (const [i, r] of page.slice(start, start + room).entries())
      lines.push(summary(r, w, start + i === pick && mode === 'list'))
  }
  if (h >= 5) {
    while (lines.length < h - 2) lines.push('')
    lines.push(
      divider,
      dim(
        fit(
          s.message ||
            (!page.length
              ? 'q Close'
              : mode === 'list'
                ? '↑↓  Enter View   Esc Back   q'
                : '↑↓  Enter View   b Plans   q'),
          w,
        ),
      ),
    )
  }
  return { lines: lines.slice(0, h).map((l) => ' ' + l), offset: 0 }
}
export function sessionReport(id: string, v?: Snapshot, online = false) {
  const p = v?.plan ? subject(v.plan) : undefined
  const state = !online || !p ? 'idle' : p.complete ? 'done' : p.checked ? 'working' : 'idle'
  const b64 = (s: string) => Buffer.from(s).toString('base64').replace(/=+$/, '')
  const title = !online ? 'Offline' : v?.ended ? 'Session ended' : 'Session plan'
  const msg =
    (!online ? 'Waiting for Hive' : p ? p.checked + ' of ' + p.total + ' steps' : 'Session ended') +
    ' :: refs=' +
    Buffer.from(JSON.stringify({ session: id, plan: p?.name })).toString('base64url') +
    ' :: seq=' +
    (v?.revision ?? 0)
  return (
    '\x1b]7501;state=' +
    state +
    ':id=' +
    recordId(id) +
    ':app=block:title=' +
    b64(title) +
    ':msg=' +
    b64(msg) +
    '\x1b\\'
  )
}
