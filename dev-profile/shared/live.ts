import { bounded, result, type Connection } from './client.ts'
import { cache, cached } from './context.ts'
import type { Snapshot } from './model.ts'

// Subscribe before the first read. Events only invalidate the last snapshot.
// A reconnect always reads again, even when the last observed revision was current.
export function follow(
  client: Connection,
  notify: (view: Snapshot | undefined, live: boolean) => void,
  initial = '',
) {
  let home = initial,
    key = home,
    offset = 0
  let current = cached(client.id)
  if (key && current?.plan?.name !== key) current = undefined
  let connected = false,
    stopped = false,
    serial = 0,
    reading = false,
    dirty = false,
    backoff = 500
  let retry: ReturnType<typeof setTimeout> | undefined
  let wire: ReturnType<Connection['watch']> | undefined
  const offline = () => {
    connected = false
    notify(current, false)
  }
  const reconnect = () => {
    if (stopped || retry) return
    serial++
    const old = wire
    wire = undefined
    offline()
    void old?.dispose().catch(() => {})
    retry = setTimeout(() => {
      retry = undefined
      open()
    }, backoff)
    backoff = Math.min(10000, backoff * 2)
  }
  async function refresh() {
    dirty = true
    if (reading || !connected || stopped) return
    reading = true
    try {
      while (dirty && connected && wire && !stopped) {
        dirty = false
        const token = serial,
          link = wire
        try {
          const snapshot = await bounded(() => link.view(key, offset), 5500)
          if (token !== serial || !connected || stopped) continue
          if (!snapshot.ok && key) {
            if (key === home) home = ''
            key = home
            offset = 0
            dirty = true
            continue
          }
          const next = result(snapshot)
          if (current && next.revision < current.revision) continue
          if (next.ended && key !== home) {
            key = home
            offset = 0
            dirty = true
            continue
          }
          current = next
          try {
            cache(client.id, next)
          } catch {
            /* The live view works without a disk cache. */
          }
          backoff = 500
          notify(next, true)
        } catch {
          if (serial === token && !stopped) reconnect()
        }
      }
    } finally {
      reading = false
    }
  }
  function open() {
    if (stopped) return
    const link = client.watch()
    wire = link
    link.on('changed', (revision: number) => {
      if (link === wire && (!current || revision > current.revision)) void refresh()
    })
    link.onOpen(() => {
      if (link !== wire) return
      connected = true
      serial++
      void refresh()
    })
    link.onClose(() => {
      if (link === wire) {
        serial++
        offline()
      }
    })
    link.onError(() => {
      if (link === wire) reconnect()
    })
    link.onStatusChange((s) => {
      if (link === wire && s === 'idle') reconnect()
    })
  }
  notify(current, false)
  open()
  return {
    select(name = home, page = 0) {
      key = name
      offset = page
      serial++
      void refresh()
    },
    refresh,
    reconnect,
    async close() {
      stopped = true
      serial++
      clearTimeout(retry)
      await wire?.dispose()
    },
  }
}
