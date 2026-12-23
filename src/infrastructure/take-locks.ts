// Which takes a tab is using.

import type { TakeLocks } from '../application/ports.ts'

/** Web Locks, which the browser frees when a tab goes away. Without them no take can be held. */
export function webTakeLocks(locks: LockManager | undefined): TakeLocks {
  return {
    hold: (id) =>
      new Promise((resolve, reject) => {
        if (!locks) return resolve(null)
        locks
          .request(`cool-edit-pro-take:${id}`, { ifAvailable: true }, (lock) => {
            if (!lock) return resolve(null)
            // The lock is held until this promise resolves.
            return new Promise<void>((release) => resolve(() => release()))
          })
          .catch(reject)
      }),
  }
}

export function memoryTakeLocks(): TakeLocks {
  const held = new Set<string>()
  return {
    hold: async (id) => {
      if (held.has(id)) return null
      held.add(id)
      let released = false
      return () => {
        if (!released) held.delete(id)
        released = true
      }
    },
  }
}
