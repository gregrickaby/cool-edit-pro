// The script collections Scripts & Batch Processing keeps: each as its `.scp` text, with the last one open remembered.

import { errorText } from '../domain/error-text.ts'
import { parseCollection, writeCollection, type Script, type ScriptCollection } from '../domain/script.ts'
import type { ScriptBackend } from './ports.ts'

const LAST_KEY = 'last'
export const DEFAULT_COLLECTION = 'Scripts'
export const COLLECTION_NAME_MAX = 100

/** A collection's name for a file name: the name without its `.scp`. */
export function collectionNameFor(fileName: string): string {
  const name = fileName.replace(/\.scp$/i, '').trim()
  return (name === '' ? DEFAULT_COLLECTION : name).slice(0, COLLECTION_NAME_MAX)
}

/** Holds the open collection and saves it after each change. */
export class ScriptStore {
  #backend: ScriptBackend
  #name: string | null = null
  #collection: ScriptCollection | null = null

  constructor(backend: ScriptBackend) {
    this.#backend = backend
  }

  /** The open collection's name, or null when none is open. */
  get name(): string | null {
    return this.#name
  }

  /** The scripts of the open collection, in order. */
  get scripts(): readonly Script[] {
    return this.#collection?.scripts ?? []
  }

  /** Opens the collection that was open last. A missing or unreadable one leaves none open. */
  async load(): Promise<void> {
    const name = await this.#backend.last.get(LAST_KEY)
    if (name === undefined) return
    const stored = await this.#backend.collections.get(name)
    if (!stored) return
    try {
      this.#collection = parseCollection(stored.text)
      this.#name = stored.name
    } catch {
      this.#collection = null
      this.#name = null
    }
  }

  /** Opens a collection from `.scp` text and keeps it under `name`. Throws a readable error, leaving the open one as it was. */
  async open(name: string, text: string): Promise<void> {
    const collection = parseCollection(text)
    this.#collection = collection
    this.#name = collectionNameFor(name)
    await this.#save()
  }

  /** Opens the saved collection called `name`, or starts an empty one when there is none. */
  async create(name: string): Promise<void> {
    const key = collectionNameFor(name)
    const stored = await this.#backend.collections.get(key)
    if (stored) {
      this.#collection = parseCollection(stored.text)
      this.#name = key
      await this.#save()
      return
    }
    this.#name = key
    this.#collection = { title: key, scripts: [] }
    await this.#save()
  }

  /**
   * Appends a script, opening a collection called Scripts first when none is open. Returns its index. Throws a
   * readable error, leaving the collection as it was, when the saved collection couldn't be read back, such as one over
   * the read limits.
   */
  async add(script: Script): Promise<number> {
    if (!this.#collection) await this.create(DEFAULT_COLLECTION)
    const collection = this.#collection as ScriptCollection
    collection.scripts.push(script)
    try {
      parseCollection(writeCollection(collection))
    } catch (e) {
      collection.scripts.pop()
      throw new Error(`“${script.title}” wasn’t added: ${errorText(e)}`, { cause: e })
    }
    await this.#save()
    return collection.scripts.length - 1
  }

  /** The open collection as `.scp` text, or null when none is open. */
  text(): string | null {
    return this.#collection ? writeCollection(this.#collection) : null
  }

  async #save(): Promise<void> {
    const text = this.text()
    if (this.#name === null || text === null) return
    await this.#backend.collections.put(this.#name, { name: this.#name, text })
    await this.#backend.last.put(LAST_KEY, this.#name)
  }
}
