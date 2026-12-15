import { readFileSync, realpathSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { basename, dirname, relative } from 'node:path'
import { clean, label, slug, load, type Plan } from '../buildplan/plan.ts'
import { items, progress } from '../buildplan/view.ts'
import { sessionEdit, sessionId, subject, checkName, type Origin, type Snapshot } from './model.ts'
import { cache, cached, line, remember } from './context.ts'
import { withSession, sessions } from './client.ts'

type Options = {
  id?: string
  named?: string
  revision?: string
  request?: string
  block?: string
  ghostty?: string
  agentPlan?: string
}
const short = (n: number) => String(n).padStart(2, '0')
export function sourceFor(path: string) {
  const file = realpathSync(path)
  if (!/\.md$/i.test(file)) throw Error('Choose a Markdown file.')
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', dirname(file), ...args], {
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    }).trim()
  let ref = basename(file) + ' · imported copy'
  try {
    const root = git('rev-parse', '--show-toplevel')
    if (!git('status', '--porcelain', '--', file) && git('ls-files', '--error-unmatch', '--', file)) {
      ref = basename(root) + '@' + git('rev-parse', 'HEAD') + ' / ' + relative(root, file)
    }
  } catch {
    /* A local document can be imported explicitly. */
  }
  return { source: readFileSync(file, 'utf8'), ref }
}
export function localOutline(key: string) {
  const plan = load(key)
  if (plan.markdown) return { ...sourceFor(plan.markdown), title: label(plan) }
  if (!plan.phases.length || plan.phases.some((p) => !p.steps.length))
    throw Error('Add steps before sharing this plan.')
  return {
    title: label(plan),
    ref: '',
    source: plan.phases
      .map(
        (phase, i) =>
          '## Phase ' +
          (i + 1) +
          ' — ' +
          clean(phase.title) +
          '\n' +
          phase.steps
            .map(
              (step) =>
                '- [' +
                (step.done ? 'x' : ' ') +
                '] ' +
                clean(step.text) +
                (step.detail ? ' | ' + clean(step.detail) : ''),
            )
            .join('\n'),
      )
      .join('\n'),
  }
}
export async function createSession(
  title: string,
  key: string,
  project?: string,
  local?: string,
  origin?: Origin,
) {
  const id = sessionId()
  const imported = local ? localOutline(local) : undefined
  await withSession(id, (c) =>
    c.change({
      op: 'start',
      key: checkName(key),
      expected: 0,
      args: [imported?.title || title, ...(imported?.ref ? [imported.ref] : [])],
      ...(project ? { project } : {}),
      ...(origin ? { origin } : {}),
      ...(imported ? { source: imported.source } : {}),
    }),
  )
  return id
}
function printPlan(plan: Plan) {
  console.log(clean(label(plan)) + '  ·  ' + progress(plan).summary)
  for (const row of items(plan)) {
    if (row.count) console.log('\n' + short(row.number) + '  ' + row.text)
    else
      console.log(
        '  ' +
          (row.done ? '✓' : '○') +
          '  ' +
          short(row.number) +
          '  ' +
          row.text +
          (row.detail ? '  ·  ' + row.detail : ''),
      )
  }
}
export function describe(id: string, v: Snapshot, offline = false) {
  console.log(
    'Session ' +
      id +
      '  ·  ' +
      (offline ? 'Offline, last confirmed view' : v.ended ? 'Ended' : 'Hive') +
      '  ·  revision ' +
      v.revision,
  )
  const p = v.plan
  if (!p) return
  console.log('Plan ' + p.name + '  ·  ' + progress(p).summary + '  ·  revision ' + p.revision)
  if (p.handoff) console.log('Deep handoff · stays available after the session ends')
  if (p.linked) console.log('Source ' + clean(p.linked))
  if (p.starter) console.log('Starter outline. Use buildplan write to set the steps.')
  const next = items(p).find((row) => !row.count && !row.done)
  if (next) console.log('Next ' + short(next.number) + '  ' + next.text)
  else if (subject(p).complete && !v.ended)
    console.log('✓ ' + clean(label(p)) + '  ·  For the next request use buildplan quick or buildplan new.')
}
export async function sessionList(cursor = '') {
  const result = await sessions(cursor)
  const rows = []
  for (let i = 0; i < result.ids.length; i += 4) {
    rows.push(
      ...(await Promise.all(
        result.ids.slice(i, i + 4).map(async (id) => {
          try {
            const v = await withSession(id, (c) => c.read())
            return { id, title: v.title, active: v.active, ended: v.ended, project: v.project, now: line(v) }
          } catch {
            return { id, title: 'Unavailable', active: '', now: '', ended: false }
          }
        }),
      )),
    )
  }
  return { ...result, rows }
}
export async function runShared(command: string, rest: string[], opt: Options) {
  const { id, named, block, ghostty, request, revision } = opt
  const json = rest.includes('--json')
  const all = rest.includes('--all')
  rest = rest.filter((a) => !['--json', '--all'].includes(a))
  const text = rest.join(' ')
  if (command === 'sessions') {
    const result = await sessionList(rest[0])
    if (json) console.log(JSON.stringify(result))
    else {
      for (const v of result.rows)
        console.log(v.id + '  ' + (v.ended ? 'Ended' : clean(v.title)) + '  ' + v.now)
      if (!result.rows.length) console.log('No shared sessions.')
      if (result.cursor) console.log('More    buildplan sessions ' + result.cursor)
    }
    return
  }
  if (command === 'start') {
    const title = clean(text || 'Work')
    const key = checkName(slug(named || title))
    const { repository, currentHost } = await import('../integrations/routing.ts')
    const repo = repository(process.cwd())
    const created = await createSession(
      title,
      key,
      repo.project,
      undefined,
      repo.revision ? { revision: repo.revision, dirty: !!repo.sourceDirty, host: currentHost } : undefined,
    )
    console.log(json ? JSON.stringify({ session: created, plan: key }) : created)
    return
  }
  if (!id) throw Error('Use buildplan start "Title" or select a session.')
  const pinned = named || opt.agentPlan || ''
  if (command === 'locations') {
    const rows = await withSession(id, (c) => c.locations())
    if (json) console.log(JSON.stringify(rows))
    else for (const r of rows) console.log([r.tier, r.host, r.agent, r.key, r.session, r.anchor].join('  '))
    return
  }
  if (command === 'statusline') {
    const v = cached(id)
    if (v?.plan && (!pinned || pinned === v.plan.name)) console.log(line(v))
    return
  }
  if (command === 'sidecar') {
    const { pane } = await import('./pane.ts')
    return pane(id, pinned)
  }
  if (command === 'open') {
    const selected = text ? checkName(slug(text)) : pinned
    await withSession(id, (c) => c.read(selected))
    if (block) {
      const { openSessionPane } = await import('./rex.ts')
      console.log(JSON.stringify(openSessionPane(block, id, selected)))
    } else if (ghostty) {
      const { openGhostty } = await import('../buildplan/ghostty.ts')
      const view = openGhostty(ghostty, undefined, id)
      remember('ghostty-' + ghostty.toLowerCase(), id)
      console.log(JSON.stringify(view))
    } else throw Error('Select the Rex block or Ghostty terminal.')
    return
  }
  if (revision !== undefined && !/^\d+$/.test(revision)) throw Error('Use a numeric revision.')
  const writes = [
    'write',
    'done',
    'undo',
    'check',
    'uncheck',
    'phase',
    'step',
    'edit',
    'rm',
    'focus',
    'new',
    'quick',
    'use',
    'import',
    'end',
    'handoff',
    'return',
  ]
  if (!writes.includes(command) && !['list', 'show', 'here'].includes(command))
    throw Error('Use buildplan --help for session commands.')
  const creating = command === 'new' || command === 'quick' || command === 'import'
  const reading = command === 'show' || command === 'here'
  const source = command === 'write' ? await readOutline() : undefined
  await withSession(id, async (c) => {
    const target = creating || command === 'use' || command === 'end' || command === 'list' ? '' : pinned
    let v: Snapshot
    try {
      v = await c.read(target, 0, command === 'list' && all)
    } catch (e) {
      const old = cached(id)
      if (!reading || json || !old || (target && target !== old.plan?.name)) throw e
      describe(id, old, true)
      if (command === 'show' && old.plan) printPlan(old.plan)
      process.exitCode = 1
      return
    }
    try {
      cache(id, v)
    } catch {
      /* A full disk cannot prevent reading or confirming an edit. */
    }
    if (command === 'list') {
      const rows = [...v.recent]
      while (rows.length < v.total) {
        const page = await c.read('', rows.length, all)
        if (page.revision !== v.revision || !page.recent.length) throw Error('Plans changed. Run list again.')
        rows.push(...page.recent)
      }
      if (json) console.log(JSON.stringify(rows))
      else if (!rows.length) console.log(v.ended ? 'Session ended.' : 'No plans.')
      else
        for (const row of rows)
          console.log(
            (row.name === v.active ? '* ' : '  ') +
              (row.complete ? '✓ ' : '○ ') +
              row.name +
              '  ' +
              row.checked +
              '/' +
              row.total +
              '  ' +
              row.title,
          )
      return
    }
    if (reading) {
      if (json) console.log(JSON.stringify(command === 'show' ? (v.plan ?? null) : v))
      else if (command === 'show' && v.plan) printPlan(v.plan)
      else describe(id, v)
      return
    }
    if (v.ended && !v.plan?.handoff) throw Error('This session has ended.')
    let args = rest
    let key = v.plan?.name || ''
    let outline = source
    if (creating || command === 'use') {
      const title = command === 'quick' || command === 'import' ? rest[0] : text
      if (!title) throw Error('Enter a title.')
      key = checkName(slug(named || title))
      if (command === 'import') {
        if (rest.length !== 2) throw Error('Use buildplan import NAME FILE.md')
        const imported = sourceFor(rest[1])
        args = [title, imported.ref]
        outline = imported.source
      } else if (command === 'new') args = [title]
    }
    const expected =
      revision !== undefined ? Number(revision) : sessionEdit(command) ? v.revision : v.plan!.revision!
    const receipt = await c.change({
      request,
      op: command,
      key,
      args,
      expected,
      ...(outline === undefined ? {} : { source: outline }),
      ...(command === 'write' && revision !== undefined ? { replace: true } : {}),
    })
    if (command === 'end')
      try {
        cache(id, { ...v, ended: true })
      } catch {
        console.error('Session ended. Remove the old local view cache when available.')
      }
    if (json) console.log(JSON.stringify(receipt))
    else
      console.log(
        command === 'end'
          ? 'Session ended. Saved plans remain available by key.'
          : key + '  ·  revision ' + receipt.planRevision,
      )
  })
}
async function readOutline() {
  if (process.stdin.isTTY) throw Error('Pipe a Markdown outline to buildplan write.')
  return Bun.stdin.text()
}
