// The Organizer's Effects tab: Cool Edit's effect list as a tree, or flat with Group By Category off.

import type { EffectEntry } from '../cool-edit-ui.ts'
import {
  buildEffectTree,
  defaultExpanded,
  flattenEffects,
  toggleGroup,
  type EffectGroup,
  type EffectLeaf,
} from './organizer-model.ts'

export interface EffectsPanelOptions {
  tree: HTMLElement
  groupButton: HTMLButtonElement
  realTimeButton: HTMLButtonElement
  effects: readonly EffectEntry[]
  /** Effect name to a marker for effects the app can run, so their groups start open. */
  actions: Record<string, string>
  /** Menu path to the app action of an effect with no dialog, such as Effects > Silence. */
  commands: Readonly<Record<string, string>>
  /** Opens an effect's dialog, or runs the action from `commands`. */
  open: (target: string) => void
}

export class EffectsPanel {
  #o: EffectsPanelOptions
  #tree: EffectGroup[]
  #expanded: Set<string>
  #grouped = true
  #selected: string | null = null

  constructor(o: EffectsPanelOptions) {
    this.#o = o
    this.#tree = buildEffectTree(o.effects, { ...o.actions, ...o.commands })
    this.#expanded = defaultExpanded(this.#tree)
    o.groupButton.setAttribute('aria-pressed', 'true')
    o.groupButton.addEventListener('click', () => {
      this.#grouped = !this.#grouped
      o.groupButton.setAttribute('aria-pressed', String(this.#grouped))
      this.render()
    })
    // Real-time effects don't exist in a browser tab.
    o.realTimeButton.disabled = true
    this.render()
  }

  render(): void {
    const items = this.#grouped
      ? this.#tree.flatMap((g) => this.#group(g))
      : flattenEffects(this.#tree).map((e) => this.#leaf(e, false))
    this.#o.tree.replaceChildren(...items)
  }

  #group(group: EffectGroup): HTMLElement[] {
    const open = this.#expanded.has(group.name)
    const row = document.createElement('div')
    row.className = 'tree-group'
    row.setAttribute('role', 'treeitem')
    row.setAttribute('aria-expanded', String(open))
    row.tabIndex = 0
    const box = document.createElement('span')
    box.className = 'tree-box'
    box.textContent = open ? '−' : '+'
    box.setAttribute('aria-hidden', 'true')
    row.append(box, group.name)
    const toggle = () => {
      this.#expanded = toggleGroup(this.#expanded, group.name)
      this.render()
    }
    row.addEventListener('click', toggle)
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        toggle()
      }
    })
    return open ? [row, ...group.effects.map((e) => this.#leaf(e, true))] : [row]
  }

  #hasDialog(fx: EffectLeaf): boolean {
    return fx.name in this.#o.actions
  }

  #leaf(fx: EffectLeaf, indented: boolean): HTMLElement {
    const row = document.createElement('div')
    row.className =
      'tree-leaf' + (indented ? ' indented' : '') + (fx.action || this.#hasDialog(fx) ? '' : ' unavailable')
    row.setAttribute('role', 'treeitem')
    row.setAttribute('aria-selected', String(this.#selected === fx.name))
    if (this.#selected === fx.name) row.classList.add('selected')
    row.tabIndex = 0
    row.textContent = fx.name
    const run = () => {
      if (fx.action || this.#hasDialog(fx)) this.#o.open(fx.action ?? fx.name)
    }
    row.addEventListener('click', () => {
      this.#selected = fx.name
      for (const r of this.#o.tree.querySelectorAll('.tree-leaf')) {
        const on = r === row
        r.classList.toggle('selected', on)
        r.setAttribute('aria-selected', String(on))
      }
    })
    row.addEventListener('dblclick', run)
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') run()
    })
    if (!fx.action && !this.#hasDialog(fx)) row.setAttribute('aria-disabled', 'true')
    return row
  }
}
