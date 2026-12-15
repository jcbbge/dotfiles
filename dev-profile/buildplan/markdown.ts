import type { Plan, Phase } from './plan.ts'

function plain(s: string) {
  return s
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*\x60]/g, '')
    .trim()
}

export function parsePlan(source: string) {
  let title = ''
  const phases: Phase[] = []
  let phase: Phase | undefined
  let total = 0
  let fence = ''
  for (const line of source.split(/\r?\n/)) {
    const delimiter = line.trimStart().match(/^(\x60{3,}|~{3,})/)?.[1]
    if (delimiter) {
      if (!fence) fence = delimiter
      else if (delimiter.startsWith(fence)) fence = ''
      continue
    }
    if (fence) continue
    if (/^#\s/.test(line)) title ||= plain(line.slice(2))
    if (/^##\s/.test(line)) {
      const h = line.match(/^##\s+Phase\s+(\d+)\s*(?:[—–:.-]\s*|\s+)(.+)$/i)
      phase = undefined
      if (!h) continue
      if (Number(h[1]) !== phases.length + 1) throw Error('Phases must start at 1 and stay in order.')
      phase = { title: plain(h[2]), steps: [] }
      phases.push(phase)
      continue
    }
    if (!phase) continue
    const step = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.+?)\s*$/)
    if (!step) continue
    const raw = step[2].replace(/^\*\*/, '')
    const numbered = raw.match(/^(\d+)[.)]\s+(.+)$/)
    if (numbered && Number(numbered[1]) !== total + 1)
      throw Error('Expected step ' + (total + 1) + '. Continue numbering across phases.')
    const body = numbered?.[2] ?? raw
    const [headline, ...rest] = body.includes('**') ? body.split('**') : body.split(' | ')
    const text = plain(headline).replace(/\.$/, '')
    if (!text) throw Error('Step ' + (total + 1) + ' needs a title.')
    const detail = plain(rest.join(' '))
    phase.steps.push({ text, done: step[1] !== ' ', ...(detail ? { detail } : {}) })
    total++
  }
  if (!total || phases.some((p) => !p.title || !p.steps.length))
    throw Error('Use ## Phase 1 — Title followed by at least one - [ ] step per phase.')
  return { title, phases }
}

export function starter(name: string, key: string): Plan {
  return {
    name: key,
    title: name,
    starter: true,
    subtitle: 'Build plan',
    phases: [
      {
        title: 'Scope',
        steps: [
          { text: 'Define the outcome', done: false, detail: 'Describe the result and how to recognize it.' },
          {
            text: 'Check existing work',
            done: false,
            detail: 'Find prior decisions, constraints and work already in progress.',
          },
        ],
      },
      {
        title: 'Build',
        steps: [
          {
            text: 'Make the changes',
            done: false,
            detail: 'Replace this outline with the actual work in dependency order.',
          },
        ],
      },
      {
        title: 'Verify',
        steps: [
          {
            text: 'Check the result',
            done: false,
            detail: 'Exercise the changed paths and the workflow the user cares about.',
          },
        ],
      },
      {
        title: 'Finish',
        steps: [
          {
            text: 'Hand off the work',
            done: false,
            detail: 'Share what was verified and any remaining decisions.',
          },
        ],
      },
    ],
  }
}
