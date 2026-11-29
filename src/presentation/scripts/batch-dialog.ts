// Batch Process (Cool Edit's dialog 131), a modal dialog that the Scripts window's Batch Run opens: the files to run
// the selected script on, the folder to save to, the output name template and format. Begin closes it and hands the
// run to main.ts.

import { errorText } from '../../domain/error-text.ts'
import type { AudioCodec } from '../../application/audio-codec.ts'
import type { SessionFolder } from '../../application/ports.ts'
import type { SampleFormat } from '../../domain/audio.ts'
import { DEFAULT_BATCH_TEMPLATE, swapTemplateExtension } from '../../domain/batch.ts'
import type { Script } from '../../domain/script.ts'
import {
  BATCH_ALWAYS_DISABLED,
  BATCH_AUDIO_ACCEPT,
  BATCH_ID as ID,
  addSources,
  batchEnabled,
  batchFormats,
  capText,
  folderText,
  formatRows,
  removeRows,
  scriptLineText,
  sourceRows,
  type BatchFormat,
  type ScanResult,
} from './batch-model.ts'
import { openDialog, type DialogHandle } from '../dialog.ts'
import { SCRIPTS_HELP, openHelp } from '../help-pages.ts'

/** A picked source file, read only when the batch or Scan List needs its bytes. */
export interface BatchFile {
  name: string
  read(): Promise<Uint8Array>
}

/** What Begin hands over. `folder` is null where each output downloads. */
export interface BatchRequest {
  script: Script
  files: BatchFile[]
  template: string
  format: BatchFormat
  folder: SessionFolder | null
  overwrite: boolean
}

export interface BatchDialogOptions {
  script: Script
  /** Whether the browser can write to a folder. */
  folders: boolean
  pickFiles: (accept: string, maxBytes: number) => Promise<BatchFile[]>
  maxBytes: number
  /** Asks for a folder to write to. Resolves null when the user cancels. */
  openFolder: () => Promise<SessionFolder | null>
  supported: () => Promise<readonly AudioCodec[]>
  /** Decodes a file and gives its format. Rejects when it can't be read. */
  decodeFormat: (bytes: Uint8Array) => Promise<SampleFormat>
  begin: (request: BatchRequest) => void
  status: (message: string) => void
}

/** Opens the dialog. */
export function openBatch(o: BatchDialogOptions): DialogHandle {
  const h = openDialog('app/131', { disabled: [...BATCH_ALWAYS_DISABLED] })
  let files: BatchFile[] = []
  let folder: SessionFolder | null = null
  let formats = batchFormats([])
  let format = formats[0]

  const list = h.control(ID.list)
  if (list instanceof HTMLSelectElement) list.multiple = true
  const folderField = h.control(ID.folder)
  if (folderField instanceof HTMLInputElement) folderField.readOnly = true

  const selectedRows = (): number[] =>
    list instanceof HTMLSelectElement ? [...list.options].filter((op) => op.selected).map((op) => op.index) : []

  function refresh() {
    if (h.closed) return
    const on = batchEnabled({
      files: files.length,
      selectedRows: selectedRows().length,
      folders: o.folders,
      folderPicked: folder !== null,
    })
    h.setEnabled(ID.begin, on.begin)
    h.setEnabled(ID.remove, on.remove)
    h.setEnabled(ID.scan, on.scan)
    h.setEnabled(ID.browse, on.browse)
    h.setEnabled(ID.folder, o.folders)
  }

  function showList() {
    h.setOptions(ID.list, sourceRows(files))
    h.setOptions(ID.options, [])
    refresh()
  }

  function showFormats() {
    h.setOptions(
      ID.format,
      formats.map((f) => f.label),
      formats.indexOf(format),
    )
  }

  const fail = (e: unknown) => o.status(errorText(e))

  h.setText(ID.script, scriptLineText(o.script.title))
  h.setValue(ID.template, DEFAULT_BATCH_TEMPLATE)
  h.setValue(ID.folder, folderText(null, o.folders))
  showFormats()
  showList()

  async function loadFormats() {
    const codecs = await o.supported()
    if (h.closed) return
    formats = batchFormats(codecs)
    format = formats.find((f) => f.ext === format.ext) ?? formats[0]
    showFormats()
  }
  loadFormats().catch(fail)

  h.onCommand(ID.list, refresh)

  async function addFiles() {
    const picked = await o.pickFiles(BATCH_AUDIO_ACCEPT, o.maxBytes)
    if (h.closed || picked.length === 0) return
    const added = addSources(files, picked)
    files = added.files
    if (added.dropped > 0) o.status(capText(added.dropped))
    showList()
  }
  h.onCommand(ID.add, () => addFiles().catch(fail))

  h.onCommand(ID.remove, () => {
    files = removeRows(files, selectedRows())
    showList()
  })

  async function browse() {
    const picked = await o.openFolder()
    if (h.closed || !picked) return
    folder = picked
    h.setValue(ID.folder, folderText(folder.name, o.folders))
    refresh()
  }
  h.onCommand(ID.browse, () => browse().catch(fail))

  h.onCommand(ID.format, () => {
    const select = h.control(ID.format)
    const next = select instanceof HTMLSelectElement ? formats[select.selectedIndex] : undefined
    if (!next || next === format) return
    h.setValue(ID.template, swapTemplateExtension(String(h.value(ID.template)), format.ext, next.ext))
    format = next
  })

  async function scan() {
    const scanned = files
    const results: ScanResult[] = []
    for (const f of scanned) {
      if (h.closed) return
      try {
        results.push({ name: f.name, format: await o.decodeFormat(await f.read()) })
      } catch {
        results.push({ name: f.name, format: null })
      }
    }
    if (h.closed || files !== scanned) return
    h.setOptions(ID.options, formatRows(results))
    o.status('Scanned the list.')
  }
  h.onCommand(ID.scan, () => {
    o.status('Scanning the list…')
    scan().catch(fail)
  })

  h.onCommand(ID.begin, () => {
    const request: BatchRequest = {
      script: o.script,
      files,
      template: String(h.value(ID.template)),
      format,
      folder,
      overwrite: h.value(ID.overwrite) === true,
    }
    h.close()
    o.begin(request)
  })

  h.onHelp(() => openHelp(SCRIPTS_HELP))
  return h
}
