// Saving files to disk through a link click, and TextFiles for preset files.

import type { TextFiles } from '../application/ports.ts'

export function saveBlob(fileName: string, blob: Blob): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

export const browserTextFiles: TextFiles = {
  download: (fileName, text) => saveBlob(fileName, new Blob([text], { type: 'application/json' })),
}

/** Saves bytes as a file named `fileName`. */
export function saveBytes(fileName: string, bytes: Uint8Array, type: string): void {
  saveBlob(fileName, new Blob([bytes as Uint8Array<ArrayBuffer>], { type }))
}

/**
 * Asks the user for any number of files and reads them. Resolves an empty list when they cancel. Rejects when a file
 * is larger than `maxBytes`, before reading any.
 */
export function pickFiles(accept: string, maxBytes: number): Promise<{ name: string; bytes: Uint8Array }[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = true
    input.addEventListener('cancel', () => resolve([]))
    input.addEventListener('change', () => {
      const files = [...(input.files ?? [])]
      const big = files.find((f) => f.size > maxBytes)
      if (big) return reject(new Error(`${big.name} is too large to open.`))
      Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))).then(
        resolve,
        reject,
      )
    })
    input.click()
  })
}

/**
 * Asks the user for any number of files without reading them. Each `read` loads one file's bytes when called. Resolves
 * an empty list when they cancel. Rejects when a file is larger than `maxBytes`.
 */
export function pickFileRefs(
  accept: string,
  maxBytes: number,
): Promise<{ name: string; read(): Promise<Uint8Array> }[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = true
    input.addEventListener('cancel', () => resolve([]))
    input.addEventListener('change', () => {
      const files = [...(input.files ?? [])]
      const big = files.find((f) => f.size > maxBytes)
      if (big) return reject(new Error(`${big.name} is too large to open.`))
      resolve(files.map((f) => ({ name: f.name, read: async () => new Uint8Array(await f.arrayBuffer()) })))
    })
    input.click()
  })
}

/**
 * Asks the user for one file and reads it. Resolves null when they cancel. Rejects when the file is larger than
 * `maxBytes`, before reading it.
 */
export function pickFile(accept: string, maxBytes: number): Promise<{ name: string; bytes: Uint8Array } | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.addEventListener('cancel', () => resolve(null))
    input.addEventListener('change', () => {
      const f = input.files?.[0]
      if (!f) return resolve(null)
      if (f.size > maxBytes) return reject(new Error(`${f.name} is too large to open.`))
      f.arrayBuffer().then((b) => resolve({ name: f.name, bytes: new Uint8Array(b) }), reject)
    })
    input.click()
  })
}
