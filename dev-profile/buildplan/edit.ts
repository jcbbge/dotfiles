import type { Key } from 'node:readline'
import { glyphs, type Prompt } from './view.ts'
export function editText(entry: Prompt, key: Key, chars: string) {
  const text = glyphs(entry.value)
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
