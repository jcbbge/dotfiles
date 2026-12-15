import { emitKeypressEvents, type Key } from 'node:readline'
import { clean } from '../buildplan/plan.ts'
import { items, type Prompt } from '../buildplan/view.ts'
import { connect } from './client.ts'
import { follow } from './live.ts'
import { collapsed, frame, sessionReport, type Mode } from './frame.ts'
import { subject, type Snapshot } from './model.ts'
import { editText } from '../buildplan/edit.ts'

export function pane(id: string, pin = '') {
  const input = process.stdin,
    output = process.stdout
  if (!input.isTTY || !output.isTTY) throw Error('Open the session view in a terminal.')
  const client = connect(id)
  let view: Snapshot | undefined
  let online = false,
    closed = false,
    busy = false,
    help = false,
    expanded = false,
    auto = true,
    scroll = 0
  let mode: Mode = 'focus'
  let pending: Mode | undefined
  let pick = 0,
    selected = 0,
    offset = 0
  let message = '',
    reported = ''
  type Draft = Prompt & { key: string; revision: number; op: string; row?: string }
  let edit: Draft | undefined
  let confirm: { op: string; row: string; revision: number } | undefined
  const next = () =>
    view?.plan
      ? Math.max(
          0,
          items(view.plan).findIndex((r) => !r.count && !r.done),
        )
      : 0
  function draw() {
    if (closed) return
    const screen = frame(view, online, mode, pick, {
      columns: output.columns,
      rows: output.rows,
      selected,
      offset,
      expanded,
      scroll,
      help,
      prompt: edit,
      message,
    })
    offset = screen.offset
    const report =
      process.env.TERM_PROGRAM === 'rex' || process.env.BUILDPLAN_REX === '1'
        ? sessionReport(id, view, online)
        : ''
    const rows = screen.lines.map((l, i) => '\x1b[' + (i + 1) + ';1H\x1b[2K' + l)
    output.write(
      '\x1b[?2026h' + (report === reported ? '' : report) + '\x1b[2J' + rows.join('') + '\x1b[?2026l',
    )
    reported = report
  }
  function reset() {
    confirm = undefined
    edit = undefined
    expanded = help = false
    auto = true
    offset = scroll = 0
    selected = next()
    message = ''
  }
  output.write('\x1b[?1049h\x1b[?25l')
  const feed = follow(
    client,
    (v, live) => {
      const prior = view
      const name = prior?.recent[pick]?.name
      view = v
      online = live
      if (pending && live) {
        mode = pending
        pending = undefined
        reset()
      }
      if (v?.ended && !v.plan) mode = 'focus'
      if (!live || v?.plan?.name !== prior?.plan?.name || v?.ended !== prior?.ended) reset()
      else if (prior?.revision !== v?.revision) {
        confirm = undefined
        if (edit && edit.revision !== v?.plan?.revision) {
          edit = undefined
          message = 'Plan changed. Edit again.'
        } else message = ''
        if (auto) selected = next()
        if (v?.plan) selected = Math.min(selected, Math.max(0, items(v.plan).length - 1))
        if (mode === 'list' && name) pick = Math.max(0, v?.recent.findIndex((r) => r.name === name) ?? 0)
        if (
          v?.plan &&
          subject(v.plan).complete &&
          !prior?.plan?.phases.every((p) => p.steps.every((s) => s.done))
        )
          mode = 'focus'
      }
      pick = Math.min(pick, Math.max(0, (v?.recent.length ?? 0) - 1))
      draw()
    },
    pin,
  )
  async function update(key: string, op: string, args: string[], expected: number) {
    if (!online || busy || closed) return
    busy = true
    message = 'Saving…'
    draw()
    try {
      const receipt = await client.change({ key, op, args, expected })
      auto = true
      message = ''
      if (!view || view.revision < receipt.revision) await feed.refresh()
      else selected = next()
    } catch (e) {
      message = clean((e as Error).message)
      void feed.refresh()
    } finally {
      busy = false
      draw()
    }
  }
  function select(nextMode: Mode, name?: string, page = 0) {
    reset()
    if (!online) {
      if ((name && name !== view?.plan?.name) || page !== view?.offset)
        message = 'Reconnect to view another plan.'
      else mode = nextMode
      return
    }
    pending = nextMode
    message = 'Loading…'
    feed.select(name, page)
  }
  function onKey(chars: string, key: Key = {}) {
    const k = key.name || ''
    const enter = k === 'enter' || k === 'return'
    message = ''
    if (edit) {
      if (k === 'escape' || (key.ctrl && k === 'c')) edit = undefined
      else if (enter) {
        if (!edit.value.trim()) return
        const d = edit
        edit = undefined
        void update(d.key, d.op, d.row ? [d.row, d.value] : [d.value], d.revision)
      } else editText(edit, key, chars)
      draw()
      return
    }
    if (k === 'q' || (key.ctrl && k === 'c')) return void quit()
    if (k === 'r') {
      if (!online) feed.reconnect()
      else void feed.refresh()
      return
    }
    if (busy || (pending && online)) return
    if (!view?.plan) return
    const plan = view.plan
    if (k === 'escape' && (help || expanded || confirm)) {
      confirm = undefined
      help = expanded = false
      scroll = 0
      draw()
      return
    }
    if (confirm) {
      const take = confirm
      confirm = undefined
      if (k === 'y') void update(plan.name, take.op, [take.row], take.revision)
      draw()
      return
    }
    if (k === 'escape' && mode !== 'focus') {
      pick = 0
      select('focus')
      draw()
      return
    }
    if (k === 'b') {
      pick = 0
      select(mode === 'list' ? 'focus' : 'list')
      draw()
      return
    }
    const direction = ['up', 'k'].includes(k) ? -1 : ['down', 'j'].includes(k) ? 1 : 0
    if (mode === 'list' || (collapsed(view) && mode === 'focus')) {
      const count = view.recent.length
      if (!count) return
      if (enter) {
        const name = mode === 'focus' ? plan.name : view.recent[pick]?.name
        if (!name) return
        if (!online && name !== plan.name) message = 'Reconnect to view another plan.'
        else select('detail', name)
      } else {
        mode = 'list'
        if (k === 'right' && view.offset + count < view.total) {
          pick = 0
          select('list', undefined, view.offset + count)
        } else if (k === 'left' && view.offset) {
          pick = 0
          select('list', undefined, Math.max(0, view.offset - 20))
        } else pick = Math.max(0, Math.min(count - 1, pick + direction))
      }
      draw()
      return
    }
    if (chars === '?') {
      help = !help
      scroll = 0
      draw()
      return
    }
    if (help || (expanded && ['pageup', 'pagedown'].includes(k))) {
      const page = Math.max(1, output.rows - 9)
      scroll = Math.max(0, scroll + (k === 'pageup' ? -page : k === 'pagedown' ? page : direction))
      draw()
      return
    }
    const list = items(plan),
      row = list[selected],
      end = Math.max(0, list.length - 1)
    scroll = 0
    if (enter || k === 'right') expanded = !expanded
    else if (k === 'left' || k === 'escape') expanded = false
    else if (k === 'n') {
      selected = next()
      auto = true
    } else if (['p', 's', 'e', 'space'].includes(k)) {
      const rev = plan.revision ?? 0
      if (!online) message = 'Offline. Edits resume when connected.'
      else if (plan.linked) message = 'Read-only. Edit the source file.'
      else if (view.ended && !plan.handoff) message = 'This session ended.'
      else if (k === 'space' && row) {
        const op = row.done ? 'undo' : 'done'
        if (row.count && plan.phases[Number(row.id) - 1].steps.length) {
          confirm = { op, row: row.id, revision: rev }
          message = (row.done ? 'Reopen' : 'Check') + ' all steps? y / n'
        } else void update(plan.name, op, [row.id], rev)
      } else if (k !== 'space') {
        const op = k === 'p' ? 'phase' : k === 's' ? 'step' : 'edit'
        const value = k === 'e' ? (row?.text ?? '') : ''
        if (!row && k !== 'p') message = 'Press p for the first phase.'
        else
          edit = {
            key: plan.name,
            op,
            revision: rev,
            row: k === 'p' ? undefined : k === 'e' ? row.id : row.id.split('.')[0],
            value,
            label: k === 'p' ? 'Phase' : k === 's' ? 'Step' : 'Edit',
            cursor: Array.from(value).length,
          }
      }
    } else {
      auto = false
      const page = Math.max(1, Math.floor(output.rows / 2))
      if (k === 'g' || k === 'home' || k === 'end') selected = key.shift || k === 'end' ? end : 0
      else
        selected = Math.max(
          0,
          Math.min(end, selected + (k === 'pageup' ? -page : k === 'pagedown' ? page : direction)),
        )
    }
    draw()
  }
  async function quit() {
    if (closed) return
    closed = true
    input.setRawMode(false)
    input.pause()
    output.write('\x1b[?25h\x1b[?1049l')
    const force = setTimeout(() => process.exit(0), 1200)
    try {
      await feed.close()
      await client.dispose()
    } finally {
      clearTimeout(force)
      process.exit(0)
    }
  }
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(sig, () => void quit())
  output.on('resize', draw)
  emitKeypressEvents(input)
  input.setRawMode(true)
  input.on('keypress', onKey)
  input.resume()
}
