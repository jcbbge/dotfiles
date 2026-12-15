import { expect, test } from 'bun:test'
import { sessionId, subject, type Snapshot } from '../shared/model.ts'
import { frame, sessionReport } from '../shared/frame.ts'
import { follow } from '../shared/live.ts'
import type { Connection } from '../shared/client.ts'
import { starter } from '../buildplan/markdown.ts'
import { recordId } from '../buildplan/plan.ts'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { root } from '../buildplan/plan.ts'
function make(done = false): Snapshot {
  const plan = starter('Review 🌿中🍅 ' + 'a'.repeat(30), 'review')
  if (done) for (const phase of plan.phases) for (const s of phase.steps) s.done = true
  const item = subject(plan)
  return {
    plan,
    active: 'review',
    title: 'Review',
    recent: [item, { ...item, name: 'last', title: 'Arc / Rosie', complete: true }],
    total: 2,
    ended: false,
    revision: 1,
    offset: 0,
  }
}
const screen = { rows: 28, columns: 36, offset: 0, selected: 1, expanded: false }
test('completed work collapses, Enter reveals it and a cleared board stays clear', () => {
  const active = make(),
    done = make(true)
  const show = (v: Snapshot, mode: 'detail' | 'focus' = 'focus') =>
    Bun.stripANSI(frame(v, true, mode, 0, screen).lines.join('\n'))
  expect(show(active)).toContain('✓ Arc / Rosie')
  expect(show(active)).toContain('Scope')
  expect(show(done)).not.toContain('Scope')
  expect(show(done)).toContain('✓ Review')
  expect(show(done, 'detail')).toContain('Scope')
  expect(show({ ...done, ended: true, plan: undefined, recent: [], total: 0, active: '' })).not.toContain(
    'Rosie',
  )
  expect(Bun.stripANSI(frame(active, false, 'focus', 0, screen).lines.join('\n'))).toContain('Read only')
  const id = sessionId()
  expect(sessionReport(id, done, true)).toContain('id=' + recordId(id))
  expect(sessionReport(id, done, true)).toContain('state=done')
})
test('a completed plan stays at one line with the last three others and a browse count', () => {
  const v = make(true)
  v.total = 1000
  v.recent = Array.from({ length: 20 }, (_, i) => ({
    ...v.recent[1],
    title: 'Earlier ' + i,
    name: 'earlier-' + i,
  }))
  const output = Bun.stripANSI(frame(v, true, 'focus', 0, screen).lines.join('\n'))
  expect(output).toContain('✓ Review')
  expect(output).toContain('✓ Earlier 2')
  expect(output).not.toContain('Earlier 3')
  expect(output).toContain('+996 earlier')
  expect(Bun.stripANSI(frame(v, true, 'list', 0, screen).lines.join('\n'))).toContain('Earlier 10')
})
test('narrow panes and short tabs stay within the available terminal cells', () => {
  for (const columns of [6, 12, 17, 24, 32, 44, 47])
    for (const rows of [4, 8, 12, 18, 24, 48]) {
      for (const mode of ['focus', 'list', 'detail'] as const)
        for (const v of [undefined, make(), make(true)]) {
          const { lines } = frame(v, false, mode, 0, { ...screen, rows, columns })
          expect(lines.length).toBeLessThanOrEqual(rows)
          for (const text of lines) expect(Bun.stringWidth(text)).toBeLessThanOrEqual(columns)
        }
    }
})
test('subscribe before reading, refresh after a dropped event and clear an ended, discarded pin', async () => {
  const id = sessionId()
  let revision = 1,
    ended = false,
    reads = 0
  const ops: string[] = [],
    views: string[] = []
  const wire = {
    on() {
      ops.push('listen')
    },
    onOpen(start: () => void) {
      start()
    },
    onStatusChange() {},
    onClose() {},
    onError() {},
    async dispose() {},
    async view(key: string) {
      ops.push('read')
      if (++reads > 8) throw Error('refresh loop')
      if (key && ended) return { ok: false, error: 'Unknown plan' }
      return {
        ok: true,
        value: ended
          ? { ...make(), revision, ended, active: '', recent: [], plan: undefined, total: 0 }
          : { ...make(), revision },
      }
    },
  }
  const connection = { id, watch: () => wire } as unknown as Connection
  const feed = follow(connection, (v, live) => views.push([v?.revision, live, v?.ended].join('/')), 'review')
  try {
    await Bun.sleep(15)
    expect(ops.slice(0, 2)).toEqual(['listen', 'read'])
    expect(views.at(-1)).toBe('1/true/false')
    feed.reconnect()
    expect(views.at(-1)).toBe('1/false/false')
    revision = 4
    await Bun.sleep(650)
    expect(views.at(-1)).toBe('4/true/false')
    revision++
    ended = true
    await feed.refresh()
    expect(views.at(-1)).toBe('5/true/true')
    expect(reads).toBe(4)
  } finally {
    await feed.close()
    rmSync(join(root, 'views', id + '.json'), { force: true })
  }
})
