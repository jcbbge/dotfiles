import { createHash } from 'node:crypto'
import { withSession, PlanError } from '../shared/client.ts'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { repository, currentHost, type Launch } from './routing.ts'
import type { Origin } from '../shared/model.ts'
// Independent launchers racing on the same project must reserve the same actor.
// Ending a session advances the chain. Reusing the previous ID cannot reopen it.
export function roleId(project: string, role: string, previous = '') {
  return (
    's-' +
    createHash('sha256')
      .update(JSON.stringify(['coordination', project, role, previous]))
      .digest('hex')
      .slice(0, 32)
  )
}
export async function roleSession(p: Launch) {
  if (!p.role || !p.project) throw Error('Choose a project and coordinator role.')
  const project = p.project,
    role = p.role
  let previous = ''
  for (;;) {
    const id = roleId(project, role, previous)
    const existing = await withSession(id, async (c) => {
      try {
        await c.change({
          op: 'start',
          key: 'work',
          args: [p.name],
          expected: 0,
          origin: originOf(p),
          project,
        })
        return true
      } catch (e) {
        if (
          !(e instanceof PlanError) ||
          !['Plan changed. Read it and retry.', 'This session has ended.'].includes(e.message)
        )
          throw e
        const state = await c.read()
        if (state.project !== project) throw Error('Check the existing project assignment.')
        return !state.ended
      }
    })
    if (existing) return id
    previous = id
  }
}
export function originOf(p: Launch): Origin | undefined {
  if (!p.revision) return
  return { host: p.sourceHost || currentHost, revision: p.revision, dirty: !!p.sourceDirty }
}
export function revisionHint(p: Launch, cwd = process.cwd()) {
  if (p.tier === 'L' || !p.project) return
  const destination = repository(cwd)
  if (!destination.project || destination.project !== p.project)
    throw Error('Project mismatch. Verify the destination checkout of ' + p.project + '.')
  const here = destination.revision
  const base = p.revision
  const detail = ['Project ' + p.project + ' is checked out here at ' + here + '.']
  if (base && base !== here) {
    let available = true
    try {
      execFileSync('git', ['-C', cwd, 'cat-file', '-e', base + '^{commit}'], {
        timeout: 3000,
        stdio: 'ignore',
      })
    } catch {
      available = false
    }
    detail.push(
      'The source checkout on ' +
        p.sourceHost +
        ' was ' +
        base +
        '. That revision is ' +
        (available
          ? 'available here.'
          : 'missing here. Fetch its published branch or obtain a deliberate handoff before relying on it.'),
    )
    detail.push(
      'Compare with the published base and use an isolated task worktree. Preserve the primary checkout.',
    )
  }
  if (destination.sourceDirty) detail.push('Preserve existing changes in this working tree.')
  if (p.sourceDirty && p.sourceHost !== currentHost)
    detail.push('The source computer has uncommitted files. Their contents were not transferred.')
  return detail.join(' ')
}
export function roleHint(p: Launch) {
  if (!p.role) return
  if (!p.project) throw Error('Choose a project repository for coordination.')
  if (p.role === 'orch')
    return 'You are the project orchestrator. Read ~/.config/agent-policy/EXECUTION.md and WORKFLOW.md when present. Reconcile existing ownership with cord campaign --workload SLUG --json and ~/rexconfig/docs/campaign-ownership.md. Keep scope, handoff, receipt and verification together. Await the selected outcome before dispatch.'
  const slug = p.role.slice(5)
  const ledger = 'docs/briefs/' + slug + '/STATE.md'
  if (!existsSync(join(process.cwd(), ledger))) {
    if (!p.revision) throw Error('The selected workload is missing on this host.')
    try {
      execFileSync('git', ['cat-file', '-e', p.revision + ':' + ledger], { stdio: 'ignore', timeout: 3000 })
    } catch {
      throw Error(
        'The selected workload is missing from the destination and its source revision. Publish the brief or use --local.',
      )
    }
  }
  return (
    'You coordinate ' +
    slug +
    '. First read cord campaign --workload ' +
    slug +
    ' --json, its current ledger, the matching live units and ~/rexconfig/skills/driving-a-dossier/SKILL.md. Verify one real user journey before parallel work. Preserve decisions and owners. Use cord unit for new assignments where authorized and carry the selected result through verification and landing.'
  )
}
export async function capacity(p: Launch) {
  if (p.host !== 'hive' || (!p.task && !p.role)) return
  const r = await fetch('http://127.0.0.1:7460/capacity', { signal: AbortSignal.timeout(3000) }).catch(
    () => undefined,
  )
  if (!r?.ok) throw Error('Hive capacity is unavailable. No work was submitted.')
  const report = (await r.json()) as { verdict?: string }
  if (report.verdict === 'red')
    throw Error('Hive is at capacity. No work was submitted. Retry once it clears.')
}
