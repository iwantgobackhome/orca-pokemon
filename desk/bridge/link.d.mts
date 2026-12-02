export function startLink(options: {
  managed: true
  log: (message: string) => void
  focusWorker: (id: string, stillCurrent: () => boolean) => Promise<boolean>
  request: (method: string, input?: unknown) => Promise<unknown>
}): { stop(): Promise<void>, status(): Promise<{connected: boolean, protocol?: number, firmwareVersion?: string | null}> }
