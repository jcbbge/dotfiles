import { watch, watchFile, unwatchFile } from 'node:fs'
import { emitKeypressEvents, type Key } from 'node:readline'
import {
  boundPlan,
  change,
  clean,
  load,
  locked,
  plans,
  recordId,
  save,
  sessionPath,
  type Plan,
} from './plan.ts'
import { glyphs, items, render, statusReport, type Prompt } from './view.ts'

type Edit = Prompt & { op: 'phase' | 'step' | 'edit'; id?: string; revision: number }

export function sidecar(initial: Plan, session?: string) {
  const input = process.stdin
  const output = process.stdout
  if (!input.isTTY || !output.isTTY) throw Error('the sidecar needs a terminal')
  let plan = initial
  const watchSource = () => {
    if (plan.markdown) watchFile(plan.markdown, { interval: 650 }, refresh)
  }
  const unwatchSource = () => {
    if (plan.markdown) unwatchFile(plan.markdown, refresh)
  }
  const next = () =>
    Math.max(
      0,
      items(plan).findIndex((row) => !row.count && !row.done),
    )
  let selected = next()
  let expanded = false
  let help = false
  let scroll = 0
  let follow = true
  let offset = 0
  let editing: Edit | undefined
  let confirm: { id: string; op: string; revision: number } | undefined
  let message = ''
  let published = ''

  function draw() {
    const frame = render(plan, {
      columns: output.columns,
      rows: output.rows,
      selected,
      offset,
      prompt: editing,
      message,
      expanded,
      help,
      scroll,
    })
    offset = frame.offset
    const report =
      process.env.TERM_PROGRAM === 'rex' || process.env.BUILDPLAN_REX === '1' ? statusReport(plan) : ''
    const rows = frame.lines.map((line, i) => '\x1b[' + (i + 1) + ';1H\x1b[2K' + line)
    output.write('\x1b[?2026h' + (report === published ? '' : report) + rows.join('') + '\x1b[?2026l')
    published = report
  }

  function refresh() {
    try {
      const latest = load((session && boundPlan(session)) || plan.name)
      if (latest.name !== plan.name) {
        if (published) output.write('\x1b]7501;state=clear:id=' + recordId(plan.name) + ':app=block\x1b\\')
        unwatchSource()
        plan = latest
        watchSource()
        editing = undefined
        confirm = undefined
        message = ''
        follow = true
        selected = next()
        offset = 0
        expanded = false
        help = false
        scroll = 0
        draw()
        return
      }
      if (JSON.stringify(plan) === JSON.stringify(latest)) {
        if (!editing && !confirm && message) {
          message = ''
          draw()
        }
        return
      }
      plan = latest
      selected = follow ? next() : Math.min(selected, Math.max(0, items(plan).length - 1))
      if (confirm) {
        confirm = undefined
        message = 'Plan changed. Select the phase again.'
      } else if (!editing) message = ''
    } catch (error) {
      message = clean(String(error))
    }
    draw()
  }

  function update(op: string, args: string[], revision: number) {
    try {
      locked(() => {
        const latest = load(plan.name)
        if ((latest.revision ?? 0) !== revision && op !== 'phase') {
          plan = latest
          throw Error('Plan changed. Review and retry.')
        }
        const id = change(latest, op, args)
        save(latest)
        plan = latest
        selected = Math.max(
          0,
          items(plan).findIndex((item) => item.id === id),
        )
      })
    } catch (error) {
      selected = Math.min(selected, Math.max(0, items(plan).length - 1))
      message = clean(String(error))
    }
  }

  function edit(key: Key, chars: string, entry: Edit) {
    const text = glyphs(entry.value)
    if (key.name === 'escape' || (key.ctrl && key.name === 'c')) {
      editing = undefined
      return
    }
    if (key.name === 'return' || key.name === 'enter') {
      if (!entry.value.trim()) return
      editing = undefined
      update(entry.op, entry.id ? [entry.id, entry.value] : [entry.value], entry.revision)
      return
    }
    if (key.name === 'left') entry.cursor = Math.max(0, entry.cursor - 1)
    else if (key.name === 'right') entry.cursor = Math.min(text.length, entry.cursor + 1)
    else if (key.name === 'home' || (key.ctrl && key.name === 'a')) entry.cursor = 0
    else if (key.name === 'end' || (key.ctrl && key.name === 'e')) entry.cursor = text.length
    else if (key.name === 'backspace' && entry.cursor) text.splice(--entry.cursor, 1)
    else if (key.name === 'delete') text.splice(entry.cursor, 1)
    else if (key.ctrl && key.name === 'u') {
      text.splice(0, entry.cursor)
      entry.cursor = 0
    } else if (!key.ctrl && !key.meta && chars && !/[\u0000-\u001f\u007f-\u009f]/.test(chars)) {
      const add = glyphs(chars)
      text.splice(entry.cursor, 0, ...add)
      entry.cursor += add.length
    }
    entry.value = text.join('')
  }

  function onKey(chars: string, key: Key) {
    message = ''
    if (editing) {
      edit(key, chars, editing)
      draw()
      return
    }
    if (key.name === 'q' || (key.ctrl && key.name === 'c')) return quit()
    if (!confirm && (chars === '?' || (help && key.name === 'escape'))) {
      help = !help
      scroll = 0
      draw()
      return
    }
    if (help || (expanded && ['pageup', 'pagedown'].includes(key.name ?? ''))) {
      const jump = key.name?.startsWith('page') ? Math.max(1, output.rows - 7) : 1
      if (['up', 'k', 'pageup'].includes(key.name ?? '')) scroll = Math.max(0, scroll - jump)
      if (['down', 'j', 'pagedown'].includes(key.name ?? '')) scroll += jump
      draw()
      return
    }
    if (confirm) {
      if (key.name === 'y') update(confirm.op, [confirm.id], confirm.revision)
      confirm = undefined
      draw()
      return
    }
    const list = items(plan)
    const row = list[selected]
    const revision = plan.revision ?? 0
    const last = Math.max(0, list.length - 1)
    const page = Math.max(1, Math.floor(output.rows / 2))
    if (plan.markdown && ['space', 's', 'e', 'p'].includes(key.name ?? '')) {
      message = 'Linked plan. Edit the Markdown file.'
      draw()
      return
    }
    scroll = 0
    follow = false
    switch (key.name) {
      case 'escape':
      case 'left':
        expanded = false
        break
      case 'return':
      case 'enter':
      case 'right':
        expanded = !expanded
        break
      case 'n':
        follow = true
        selected = next()
        break
      case 'up':
      case 'k':
        selected = Math.max(0, selected - 1)
        break
      case 'down':
      case 'j':
        selected = Math.min(last, selected + 1)
        break
      case 'pageup':
        selected = Math.max(0, selected - page)
        break
      case 'pagedown':
        selected = Math.min(last, selected + page)
        break
      case 'home':
        selected = 0
        break
      case 'end':
        selected = last
        break
      case 'g':
        selected = key.shift ? last : 0
        break
      case 'p':
        editing = { op: 'phase', label: 'Phase', value: '', cursor: 0, revision }
        break
      case 's':
        if (row)
          editing = {
            op: 'step',
            label: 'Step ' + row.id.split('.')[0],
            id: row.id.split('.')[0],
            value: '',
            cursor: 0,
            revision,
          }
        else message = 'Press P to add a phase first.'
        break
      case 'e':
        if (row)
          editing = {
            op: 'edit',
            label: 'Edit ' + row.id,
            id: row.id,
            value: row.text,
            cursor: glyphs(row.text).length,
            revision,
          }
        break
      case 'space':
        if (row) {
          const op = row.done ? 'undo' : 'done'
          if (row.count && plan.phases[Number(row.id) - 1].steps.length) {
            confirm = { id: row.id, op, revision }
            message = (row.done ? 'Reopen' : 'Check') + ' all steps in phase ' + row.id + '?  y / n'
          } else update(op, [row.id], revision)
        }
        break
      case 'r':
        refresh()
        break
    }
    draw()
  }

  // macOS can report only the temporary name for an atomic rename. Coalesce
  // the directory events, then read the saved plan instead of trusting a filename.
  let pending: ReturnType<typeof setTimeout> | undefined
  const watcher = watch(plans, (_, file) => {
    if (file && file !== plan.name + '.json' && !file.startsWith(plan.name + '.json.')) return
    clearTimeout(pending)
    pending = setTimeout(refresh, 25)
  })
  watchSource()
  if (session) watchFile(sessionPath(session), { interval: 280 }, refresh)
  function quit() {
    unwatchSource()
    if (session) unwatchFile(sessionPath(session), refresh)
    clearTimeout(pending)
    watcher.close()
    input.setRawMode(false)
    input.pause()
    output.write('\x1b[?25h\x1b[?1049l', () => process.exit(0))
  }
  process.on('SIGINT', quit)
  process.on('SIGTERM', quit)
  process.on('SIGHUP', quit)
  output.on('resize', draw)
  emitKeypressEvents(input)
  input.setRawMode(true)
  input.on('keypress', onKey)
  input.resume()
  output.write('\x1b[?1049h\x1b[?25l')
  refresh()
  draw()
}
