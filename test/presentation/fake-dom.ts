// A small DOM stand-in, enough for `openDialog` and the dialog helpers to run in Node. It models only what they use.

type Listener = (event: FakeEvent) => void

export interface FakeEvent {
  type: string
  target: unknown
  key?: string
  preventDefault(): void
  stopPropagation(): void
}

const FOCUSABLE_TAGS = new Set(['button', 'input', 'select', 'textarea'])

function parseCompound(compound: string): (el: FakeElement) => boolean {
  const tag = /^[a-z][a-z0-9]*/i.exec(compound)?.[0].toLowerCase()
  const classes = [...compound.matchAll(/\.([\w-]+)/g)].map((m) => m[1])
  const attrs = [...compound.matchAll(/\[([\w-]+)(?:=("?)([^\]"]*)\2)?\]/g)].map((m) => ({ name: m[1], value: m[3] }))
  return (el) =>
    (!tag || el.tagName === tag) &&
    classes.every((c) => el.classList.contains(c)) &&
    attrs.every((a) => {
      if (a.name === 'hidden') return el.hidden
      const v = el.getAttribute(a.name)
      return v !== null && (a.value === undefined || v === a.value)
    })
}

function matcher(selector: string): (el: FakeElement) => boolean {
  const tests = selector.split(',').map((s) => parseCompound(s.trim()))
  return (el) => tests.some((t) => t(el))
}

export class FakeText {
  parentNode: FakeElement | null = null
  data: string
  constructor(data: string) {
    this.data = data
  }
  get textContent(): string {
    return this.data
  }
}

type Child = FakeElement | FakeText

export class FakeElement {
  tagName: string
  children: Child[] = []
  parentNode: FakeElement | null = null
  style: Record<string, string> = {}
  dataset: Record<string, string> = {}
  hidden = false
  id = ''
  title = ''
  private attrs = new Map<string, string>()
  private listeners = new Map<string, Set<Listener>>()
  private classes = new Set<string>()
  private tabIndexValue: number | null = null
  classList = {
    add: (...names: string[]) => {
      for (const n of names) this.classes.add(n)
    },
    remove: (...names: string[]) => {
      for (const n of names) this.classes.delete(n)
    },
    contains: (name: string) => this.classes.has(name),
    toggle: (name: string, force?: boolean) => {
      const on = force ?? !this.classes.has(name)
      if (on) this.classes.add(name)
      else this.classes.delete(name)
      return on
    },
  }

  constructor(tag: string) {
    this.tagName = tag.toLowerCase()
  }

  get className(): string {
    return [...this.classes].join(' ')
  }
  set className(v: string) {
    this.classes = new Set(v.split(/\s+/).filter(Boolean))
  }
  get tabIndex(): number {
    return this.tabIndexValue ?? (FOCUSABLE_TAGS.has(this.tagName) ? 0 : -1)
  }
  set tabIndex(v: number) {
    this.tabIndexValue = v
  }
  get textContent(): string {
    return this.children.map((c) => c.textContent).join('')
  }
  set textContent(v: string) {
    this.replaceChildren(v)
  }
  get isConnected(): boolean {
    let top: FakeElement = this.parentNode ?? this
    while (top.parentNode) top = top.parentNode
    return top === fakeBody
  }
  get parentElement(): FakeElement | null {
    return this.parentNode
  }

  private adopt(nodes: (Child | string)[]): Child[] {
    return nodes.map((n) => {
      const c = typeof n === 'string' ? new FakeText(n) : n
      c.parentNode?.children.splice(c.parentNode.children.indexOf(c), 1)
      c.parentNode = this
      return c
    })
  }
  append(...nodes: (Child | string)[]): void {
    this.children.push(...this.adopt(nodes))
  }
  prepend(...nodes: (Child | string)[]): void {
    this.children.unshift(...this.adopt(nodes))
  }
  replaceChildren(...nodes: (Child | string)[]): void {
    for (const c of this.children) c.parentNode = null
    this.children = []
    this.append(...nodes)
  }
  remove(): void {
    this.parentNode?.children.splice(this.parentNode.children.indexOf(this), 1)
    this.parentNode = null
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value)
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null
  }
  addEventListener(type: string, fn: Listener): void {
    const set = this.listeners.get(type) ?? new Set()
    set.add(fn)
    this.listeners.set(type, set)
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn)
  }
  dispatch(type: string, extra: Partial<FakeEvent> = {}): void {
    const event: FakeEvent = {
      type,
      target: this,
      preventDefault() {},
      stopPropagation() {},
      ...extra,
    }
    for (const fn of this.listeners.get(type) ?? []) fn(event)
  }
  click(): void {
    if ((this as unknown as { disabled?: boolean }).disabled) return
    this.dispatch('click')
  }
  focus(): void {
    fakeDocument.activeElement = this
  }
  getClientRects(): unknown[] {
    return [{}]
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 100, height: 100 }
  }
  setPointerCapture(): void {}

  descendants(): FakeElement[] {
    const out: FakeElement[] = []
    for (const c of this.children) {
      if (c instanceof FakeElement) out.push(c, ...c.descendants())
    }
    return out
  }
  querySelectorAll(selector: string): FakeElement[] {
    const m = matcher(selector)
    return this.descendants().filter(m)
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }
  matches(selector: string): boolean {
    return matcher(selector)(this)
  }
  closest(selector: string): FakeElement | null {
    if (this.matches(selector)) return this
    return this.parentNode?.closest(selector) ?? null
  }
}

class FakeFormControl extends FakeElement {
  disabled = false
}

export class FakeButton extends FakeFormControl {
  type = 'submit'
  value = ''
}

export class FakeInput extends FakeFormControl {
  type = 'text'
  value = ''
  checked = false
  name = ''
  min = ''
  max = ''
  readOnly = false
  spellcheck = true
  inputMode = ''
  get list(): FakeElement | null {
    return null
  }
}

export class FakeTextArea extends FakeFormControl {
  value = ''
  readOnly = false
  spellcheck = true
}

export class FakeSelect extends FakeFormControl {
  size = 0
  selectedIndex = -1
  get options(): FakeElement[] {
    return this.children.filter((c): c is FakeElement => c instanceof FakeElement && c.tagName === 'option')
  }
  replaceChildren(...nodes: (Child | string)[]): void {
    super.replaceChildren(...nodes)
    this.selectedIndex = -1
  }
  get value(): string {
    return (this.options[this.selectedIndex] as FakeOption | undefined)?.value ?? ''
  }
  set value(v: string) {
    this.selectedIndex = this.options.findIndex((o) => (o as FakeOption).value === v)
  }
}

export class FakeOption extends FakeElement {
  value: string
  constructor(text = '', value = text) {
    super('option')
    this.textContent = text
    this.value = value
  }
}

export class FakeCanvas extends FakeElement {
  width = 0
  height = 0
  getContext(): null {
    return null
  }
}

const bodyElement = new FakeElement('body')
const fakeBody = bodyElement

export const fakeDocument = {
  body: bodyElement,
  activeElement: null as FakeElement | null,
  createElement(tag: string): FakeElement {
    switch (tag.toLowerCase()) {
      case 'button':
        return new FakeButton(tag)
      case 'input':
        return new FakeInput(tag)
      case 'textarea':
        return new FakeTextArea(tag)
      case 'select':
        return new FakeSelect(tag)
      case 'canvas':
        return new FakeCanvas(tag)
      default:
        return new FakeElement(tag)
    }
  },
  createTextNode(data: string): FakeText {
    return new FakeText(data)
  },
  addEventListener(type: string, fn: Listener): void {
    fakeBody.addEventListener(type, fn)
  },
  removeEventListener(type: string, fn: Listener): void {
    fakeBody.removeEventListener(type, fn)
  },
}

export const fakeWindow = {
  innerWidth: 1024,
  innerHeight: 768,
  prompt: (_message?: string): string | null => null,
}

/** Puts the stand-in on `globalThis`, so `openDialog` and the helpers find `document`, `window`, and the element classes. */
export function installFakeDom(): void {
  const g = globalThis as Record<string, unknown>
  g.document = fakeDocument
  g.window = fakeWindow
  g.HTMLElement = FakeElement
  g.HTMLInputElement = FakeInput
  g.HTMLSelectElement = FakeSelect
  g.HTMLTextAreaElement = FakeTextArea
  g.HTMLButtonElement = FakeButton
  g.HTMLCanvasElement = FakeCanvas
  g.Option = FakeOption
}

/** Empties the body and resets focus between tests. */
export function resetFakeDom(): void {
  fakeBody.replaceChildren()
  fakeDocument.activeElement = null
  fakeWindow.prompt = () => null
}
