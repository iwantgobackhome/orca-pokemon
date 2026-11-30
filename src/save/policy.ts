export const uploadInterval = 30 * 60_000

// Arm one deadline when progress is dirty. More local writes do not postpone it.
export function uploadPolicy(run: () => void) {
  let timer: NodeJS.Timeout | undefined
  let firstChange: number | undefined
  let lastAttempt = 0
  let due = Infinity

  function clear() {
    clearTimeout(timer)
    timer = undefined
    due = Infinity
  }

  return {
    refresh(dirty: boolean, lastSyncedAt: number | null) {
      if (!dirty) { clear(); firstChange = undefined; return }
      firstChange ??= Date.now()
      const deadline = Math.max(lastSyncedAt ?? firstChange, lastAttempt) + uploadInterval
      if (timer && due === deadline) return
      clear()
      due = deadline
      timer = setTimeout(() => {
        clear()
        lastAttempt = Date.now()
        run()
      }, Math.max(0, deadline - Date.now())).unref()
    },
    clear
  }
}
