#!/usr/bin/env bun
import { existsSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { items, progress } from './view.ts'
import {
  bind,
  boundPlan,
  box,
  change,
  clean,
  create,
  load,
  locked,
  phaseDone,
  planPath,
  plans,
  release,
  save,
  stepId,
  linkPlan,
  writeOutline,
  type Plan,
} from './plan.ts'

const HELP = `buildplan — a live, phased checklist for Rex and Ghostty

  buildplan sessions                 find sessions across Hive and M5
  buildplan start "Title"            start a shared session and print its ID
  buildplan --session ID here        read the same session on either machine
  buildplan quick "Goal" "A" "B"     make a short follow-up in this session
  buildplan locations                list the last Rex panes by host
  buildplan handoff                  keep this plan available after end
  buildplan return                   release the handoff without completing
  buildplan import NAME FILE.md      add a read-only Markdown snapshot
  buildplan end                      clear this session and preserve handoffs
  --local                            use files on this machine
  --request KEY --revision N         retry a specific edit safely

  buildplan open [name]              open or reuse a compact right pane
  buildplan --local link NAME FILE   follow a Markdown file on this host
  buildplan here                     show the next step and shareable plan key
  buildplan write [--revision N]     read a phased Markdown outline from stdin
  buildplan check 03 [04 …]          complete numbered steps across phases
  buildplan uncheck 03               reopen a numbered step
  rex do buildplan name=Demo         same action in Rex (also in the palette)
  buildplan phase <title>            add a phase
  buildplan step <phase> <text>      add a step to a phase (numbered <phase>.<n>)
  buildplan done <id> [<id>…]        check steps (1.2) or a whole phase (1)
  buildplan undo <id> [<id>…]        reopen steps or a whole phase
  buildplan edit <id> <text>         reword a phase (1) or a step (1.2)
  buildplan rm <id>                  remove a phase (1) or a step (1.2)
  buildplan focus <phase|auto>       pin the status line to a phase
  buildplan show [--all]             print the current phase or the whole plan
  buildplan list [--all]             find plan keys, including saved ones after end
  buildplan new <name>               create a plan and show it in this session
  buildplan use <name>               select an existing plan in this session
  buildplan --local release          stop showing a local plan
  buildplan --local delete <name>    delete a local plan
  buildplan statusline               read Claude Code's status JSON on stdin

  -p <name>          target a saved plan from any terminal or agent
  --session <id>     explicitly select a session binding
  --block <id>       open beside this Rex pane when outside its terminal

  Example: buildplan -p demo step 1 "Verify the change"`

function shownPhase(plan: Plan) {
  if (plan.focus && plan.phases[plan.focus - 1]) return plan.focus - 1
  const open = plan.phases.findIndex((phase) => !phaseDone(phase))
  return open === -1 ? plan.phases.length - 1 : open
}

function renderPhase(plan: Plan, index: number, color: boolean, width = 110) {
  const phase = plan.phases[index]
  if (!phase) return [`${plan.name}: no phases yet`]
  const bold = (s: string) => (color ? `\x1b[1m${s}\x1b[0m` : s)
  const dim = (s: string) => (color ? `\x1b[2m${s}\x1b[0m` : s)
  const done = phase.steps.filter((step) => step.done).length
  const clip = (s: string) => (color && s.length > width ? s.slice(0, width - 1) + '…' : s)
  const marker = color ? '▸' : box(phaseDone(phase))
  return [
    bold(`${marker} Phase ${index + 1}: ${clean(phase.title)}`) +
      `  ${done}/${phase.steps.length}  ${dim(plan.name)}`,
    ...phase.steps.map((step, i) => {
      const line = clip(`${color ? '  ' : ''}${box(step.done)} ${index + 1}.${i + 1} ${clean(step.text)}`)
      return step.done ? dim(line) : line
    }),
  ]
}

const argv = process.argv.slice(2)
function flag(name: string) {
  const at = argv.indexOf(name)
  if (at === -1) return
  const [, value] = argv.splice(at, 2)
  if (!value) throw Error(`missing value for ${name}`)
  return value
}

async function main() {
  const local = argv.includes('--local')
  if (local) argv.splice(argv.indexOf('--local'), 1)
  const request = flag('--request')
  const named = flag('-p')
  const revision = flag('--revision')
  let ghostty = flag('--ghostty')
  const ownTerminal = process.stdin.isTTY && !process.env.CODEX_THREAD_ID && !process.env.CODEX_TOOL_CALL_ID
  const block =
    flag('--block') ??
    (ownTerminal && !ghostty && process.env.TERM_PROGRAM === 'rex' ? process.env.REX_BLOCK : undefined)
  const explicit = flag('--session')
  if (
    !ghostty &&
    !block &&
    (!explicit || argv[0] === 'open') &&
    ownTerminal &&
    process.env.TERM_PROGRAM === 'ghostty' &&
    (argv[0] === 'open' || (!named && !process.env.BUILDPLAN_NAME && !process.env.CLAUDE_CODE_SESSION_ID))
  ) {
    ghostty = (await import('./ghostty.ts')).terminalId()
  }
  const session =
    explicit ??
    (block && 'rex-' + block) ??
    (ghostty && 'ghostty-' + ghostty.toLowerCase()) ??
    process.env.CLAUDE_CODE_SESSION_ID
  if (!local && argv[0] && !['--help', 'help', '-h'].includes(argv[0])) {
    const { attached } = await import('../shared/context.ts')
    const { validId } = await import('../shared/model.ts')
    let id = explicit
      ? validId(explicit)
        ? explicit
        : undefined
      : process.env.BUILDPLAN_SESSION || attached(session)
    if (explicit?.startsWith('s-') && !id)
      throw Error('Use the full working session ID from buildplan sessions.')
    if (
      !id &&
      !explicit &&
      argv[0] === 'open' &&
      (block || ghostty) &&
      !process.env.BUILDPLAN_NAME &&
      !boundPlan(session)
    ) {
      const title = argv.slice(1).join(' ') || named || 'Work'
      if (!named && !existsSync(planPath(title))) {
        const { createSession } = await import('../shared/commands.ts')
        const { slug } = await import('./plan.ts')
        id = await createSession(title, (slug(title) || 'work').slice(0, 90).replace(/-+$/, ''))
        argv.splice(1)
      }
    }
    if (id || argv[0] === 'sessions' || argv[0] === 'start') {
      const { runShared } = await import('../shared/commands.ts')
      await runShared(argv[0], argv.slice(1), {
        id,
        named,
        revision,
        request,
        ghostty,
        block,
        agentPlan: !explicit ? process.env.BUILDPLAN_PIN : undefined,
      })
      return
    }
  }
  const active = () => named || boundPlan(session) || (!explicit && process.env.BUILDPLAN_NAME) || undefined
  const [command, ...rest] = argv
  const text = rest.join(' ')
  const current = () => {
    const name = active()
    if (!name) throw Error('no plan selected (use buildplan open NAME or specify -p NAME)')
    return load(name)
  }
  const report = (plan: Plan) => console.log(renderPhase(plan, shownPhase(plan), false).join('\n'))

  switch (command) {
    case 'open': {
      if (block) {
        const { openRex } = await import('./rex.ts')
        const result = openRex(block, text || named || undefined)
        console.log(JSON.stringify(result))
      } else if (ghostty || (ownTerminal && process.env.TERM_PROGRAM === 'ghostty')) {
        const { openGhostty } = await import('./ghostty.ts')
        console.log(JSON.stringify(openGhostty(ghostty, text || named || undefined)))
      } else throw Error('Open in a terminal or pass --block BLOCK_ID or --ghostty TERMINAL_ID.')
      break
    }
    case 'link': {
      if (rest.length !== 2) throw Error('Use buildplan link NAME FILE.md')
      const path = realpathSync(rest[1])
      if (!/\.md$/i.test(path)) throw Error('Choose a Markdown file.')
      const linked = locked(() => linkPlan(rest[0], path))
      console.log('Linked ' + linked.name + ' · ' + progress(linked).summary)
      break
    }
    case 'write': {
      if (process.stdin.isTTY) throw Error('Pipe a Markdown outline to buildplan write.')
      if (revision !== undefined && !/^\d+$/.test(revision)) throw Error('Use a numeric revision.')
      const source = await Bun.stdin.text()
      locked(() => {
        const plan = current()
        writeOutline(plan, source, revision === undefined ? undefined : Number(revision))
        console.log(plan.name + ' · ' + progress(plan).summary)
      })
      break
    }
    case 'here': {
      if (!active()) {
        console.log('No plan bound. Use buildplan list or open a Focused session.')
        break
      }
      const plan = current()
      const next = items(plan).find((r) => !r.count && !r.done)
      console.log('Plan ' + plan.name + ' · ' + progress(plan).summary)
      if (plan.markdown) console.log('Edit ' + clean(plan.markdown))
      if (plan.starter)
        console.log('Starter outline. Use buildplan -p ' + plan.name + ' write to set the task steps.')
      if (next) console.log('Next ' + String(next.number).padStart(2, '0') + '  ' + next.text)
      break
    }
    case 'sidecar': {
      const { sidecar } = await import('./sidecar.ts')
      sidecar(current(), rest.includes('--follow') ? session : undefined)
      break
    }
    case 'statusline': {
      let id: string | undefined
      try {
        id = (await Bun.stdin.json()).session_id
      } catch {
        return
      }
      const name = boundPlan(id) || process.env.BUILDPLAN_NAME
      if (name) {
        const plan = load(name)
        if (progress(plan).status === 'Complete') {
          console.log('✓ ' + clean(plan.title || plan.name))
          return
        }
        console.log(renderPhase(plan, shownPhase(plan), true).join('\n'))
      }
      break
    }
    case 'show': {
      const plan = current()
      if (rest.includes('--json')) console.log(JSON.stringify(plan))
      else if (rest.includes('--all')) {
        console.log(plan.name)
        plan.phases.forEach((_, i) => console.log(renderPhase(plan, i, false).join('\n')))
      } else report(plan)
      break
    }
    case 'list': {
      const names = existsSync(plans) ? readdirSync(plans).filter((f) => f.endsWith('.json')) : []
      const shown = active()
      for (const file of names) {
        let plan: Plan
        try {
          plan = load(file.slice(0, -5))
        } catch {
          console.log('! ' + clean(file.slice(0, -5)) + '  source unavailable')
          continue
        }
        const steps = plan.phases.flatMap((phase) => phase.steps)
        const mark = plan.name === shown ? '*' : ' '
        console.log(`${mark} ${plan.name}  ${steps.filter((step) => step.done).length}/${steps.length}`)
      }
      if (!names.length) console.log('no plans')
      break
    }
    case 'new':
    case 'use':
      locked(() => {
        if (!session) throw Error('no session id (pass --session <id>)')
        const plan = command === 'use' ? load(text) : create(text)
        bind(session, plan.name)
        if (command === 'new') console.log(`plan ${plan.name} created and shown in this session`)
        else report(plan)
      })
      break
    case 'release':
      release(session)
      console.log('no plan shown in this session')
      break
    case 'phase':
    case 'step':
    case 'check':
    case 'uncheck':
    case 'done':
    case 'undo':
    case 'edit':
    case 'rm':
    case 'focus':
      locked(() => {
        const plan = current()
        const serial = command === 'check' || command === 'uncheck'
        const action = serial ? (command === 'check' ? 'done' : 'undo') : command
        const id = change(plan, action, serial ? rest.map((n) => stepId(plan, n)) : rest)
        save(plan)
        if (command === 'phase') console.log('phase ' + id + ': ' + clean(text))
        else if (command === 'step') console.log('step ' + id + ': ' + clean(rest.slice(1).join(' ')))
        else report(plan)
      })
      break
    case 'delete':
      locked(() => {
        const plan = load(text)
        rmSync(planPath(plan.name))
        console.log(`deleted ${plan.name}`)
      })
      break
    default:
      console.log(HELP)
  }
}

main().catch((error) => {
  console.error('buildplan: ' + clean(String(error.message ?? error)))
  process.exitCode = 1
})
