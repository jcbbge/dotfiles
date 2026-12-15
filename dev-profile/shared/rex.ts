import { join } from 'node:path'
import { rex } from '../buildplan/rex.ts'
import { locked, recordId } from '../buildplan/plan.ts'
import { remember } from './context.ts'
import { validId } from './model.ts'

type Block = { block_id: string; window_id: string; flavor: string }
type Status = { records?: { id: string }[] }
export function openSessionPane(anchor: string, id: string, pin = '') {
  if (!/^block:[\da-f-]{36}$/i.test(anchor) || !validId(id))
    throw Error('Choose the exact Rex pane and working session.')
  return locked(() => {
    const { session_id } = rex<{ session_id: string }>('session', 'inspect', anchor, '--json')
    const call = <T>(...args: string[]) => rex<T>('-s', session_id, ...args)
    const { blocks } = call<{ blocks: Block[] }>('block', 'ls', '--json')
    const terminals = blocks.filter((b) => b.flavor === 'com.superlogical.terminal.shell')
    const parent = terminals.find((b) => b.block_id === anchor)
    if (!parent) throw Error('Select a terminal in Rex.')
    const reports = (block: string) =>
      call<Status>('block', 'call', '-b', block, 'program_status').records?.some((r) => r.id === recordId(id))
    const same = terminals.find((b) => b.window_id === parent.window_id && reports(b.block_id))
    let pane = same?.block_id
    if (!pane) {
      pane = call<{ block_ids: string[] }>(
        'split',
        '-b',
        anchor,
        '--split=right',
        '--ratio',
        '20',
        '--focus=false',
        '--label',
        'Session plan',
        '--shell=none',
        '--json',
        '--',
        process.execPath,
        join(import.meta.dir, '../buildplan/buildplan.ts'),
        '--session',
        id,
        ...(pin ? ['-p', pin] : []),
        'sidecar',
      ).block_ids[0]
    }
    const until = Date.now() + 6500
    while (!reports(pane)) {
      if (Date.now() >= until) throw Error('The session pane is still starting in ' + pane + '.')
      Bun.sleepSync(55)
    }
    remember('rex-' + anchor, id)
    remember('rex-' + pane, id)
    return { session_id, block_id: pane, session: id, reused: !!same }
  }, 'views')
}
