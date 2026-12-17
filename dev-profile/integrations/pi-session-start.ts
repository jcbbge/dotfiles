// Pi extension: the session-start hook that Claude Code and Codex run from
// their hook files. It adds the Build Plan orientation for this Rex pane and
// sets BUILDPLAN_SESSION so buildplan in Pi's shell writes to the pane's plan.
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

const hook = join(homedir(), process.platform === 'darwin' ? 'bin' : '.local/bin', 'dev-profile')

function orientation(): Promise<string> {
  return new Promise((resolve) =>
    execFile(hook, ['hook'], { timeout: 8000 }, (error, stdout) => resolve(error ? '' : stdout.trim())),
  )
}

export default function (pi: any) {
  let text = ''
  let added = false
  pi.on('session_start', async (event: { reason?: string }) => {
    if (event.reason === 'reload') return
    text = await orientation()
    const session = text.match(/\bs-[0-9a-f]{32}\b/)?.[0]
    if (session) process.env.BUILDPLAN_SESSION = session
  })
  pi.on('before_agent_start', async () => {
    if (!text || added) return
    added = true
    return { message: { customType: 'buildplan-orientation', content: text, display: true } }
  })
  // The pi-isolated request filter keeps only user, assistant and tool turns, and
  // runs after allowlisted extensions. Present this one message as a user turn.
  pi.on('context_with_system', ({ messages }: { messages: any[] }) => ({
    messages: messages.map((m) =>
      m.role === 'custom' && m.customType === 'buildplan-orientation'
        ? { role: 'user', content: [{ type: 'text', text: m.content }], timestamp: m.timestamp }
        : m,
    ),
  }))
}
