import { createHash } from 'node:crypto'
import type { PluginEvents, PluginHooks } from 'orca/worker'
import type { GameEvent } from '../engine/index.ts'

// Replay keys and baselines need stable identities, not host paths, user names or titles.
const key = (...parts: (string | number)[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

export const toolEvent = (event: PluginHooks['agent.tool.after']['event']): GameEvent | null =>
  typeof event.tool === 'string' && event.tool.trim() ? { type: 'tool', name: event.tool.trim().slice(0, 120) } : null

export function doneEvent(event: PluginEvents['agent.status.changed']): GameEvent | null {
  const main = event.mainAgent
  if (event.state !== 'done' || main?.state !== 'done' || !Number.isFinite(main.stateStartedAt) ||
      (main.outcome !== 'success' && main.outcome !== 'failure')) return null
  return { type: 'done', id: key('done', event.paneKey, main.stateStartedAt), outcome: main.outcome }
}

export const workspaceEvent = (event: PluginEvents['workspace.created']): GameEvent | null =>
  event.kind === 'worktree' ? { type: 'workspace', id: key('workspace', event.workspaceId) } : null

export function tokensEvent(rows: {agent: string, sessionId: string, hostId: string, totalTokens: number}[]): GameEvent {
  const sessions = rows.filter(row => row.sessionId && Number.isSafeInteger(row.totalTokens) && row.totalTokens >= 0)
    .map(row => ({id: key('session', row.hostId, row.agent, row.sessionId), total: row.totalTokens}))
  return { type: 'tokens', sessions }
}
