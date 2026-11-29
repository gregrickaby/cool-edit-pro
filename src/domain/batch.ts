// Batch Process naming: how the Output Filename Template turns each source file's name into the name it is saved as.

/** The template Batch Process starts with. */
export const DEFAULT_BATCH_TEMPLATE = '*.wav'

const PATH_CHARS = /[/\\:]/

/** A file name split at its last dot into the name part and the extension part. No dot gives an empty extension. */
function splitName(name: string): { base: string; ext: string | null } {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? { base: name, ext: null } : { base: name.slice(0, dot), ext: name.slice(dot + 1) }
}

/** One template part over one source part: `*` is the whole source part, `?` the source character at its position. */
function expand(template: string, source: string): string {
  let out = ''
  for (let k = 0; k < template.length; k++) {
    const c = template[k]
    if (c === '*') out += source
    else if (c === '?') out += source[k] ?? ''
    else out += c
  }
  return out
}

/**
 * The output file name for `sourceName` under `template`, or null when the template gives no usable name: an empty
 * name part, `.` or `..`, or a `/`, `\` or `:`. A template with no dot gives a name with no extension, and an empty
 * extension part drops the dot.
 */
export function batchOutputName(sourceName: string, template: string): string | null {
  const src = splitName(sourceName)
  const tpl = splitName(template)
  const base = expand(tpl.base, src.base)
  const ext = tpl.ext === null ? '' : expand(tpl.ext, src.ext ?? '')
  const name = ext === '' ? base : `${base}.${ext}`
  if (base.trim() === '' || name === '.' || name === '..' || PATH_CHARS.test(name)) return null
  return name
}

/** The template with its extension changed to `toExt`, when its extension is `fromExt` (any case). Else unchanged. */
export function swapTemplateExtension(template: string, fromExt: string, toExt: string): string {
  const { base, ext } = splitName(template)
  if (ext === null || ext.toLowerCase() !== fromExt.toLowerCase()) return template
  return `${base}.${toExt}`
}
