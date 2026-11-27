import { createHash } from 'node:crypto'
import type { PluginEvents, PluginHooks } from 'orca/worker'
import type { GameEvent } from '../engine/index.ts'

// Replay keys and baselines need stable identities, not host paths, user names or titles.
const key = (...parts: (string | number)[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

export const toolEvent = (event: PluginHooks['agent.tool.after']['event']): GameEvent | null =>
  typeof event.tool === 'string' && event.tool.trim() ? { type: 'tool', name: event.tool.trim().slice(0, 120) } : null

type Status = PluginEvents['agent.status.changed']
type Lead = NonNullable<Status['mainAgent']>
type Done = Extract<GameEvent, { type: 'done' }>
type CompletionOutcome = 'success' | 'failure' | 'cancellation'
type Evidence = {
  receivedAt: number
  startedAt: number
  sessionId?: string
  state?: Lead['state']
  worked: boolean
  outcome?: CompletionOutcome
  provisionalId?: string
}

// Orca can refine a verdict after publishing done. Keep inferred successes provisional
// through its five-second Claude interrupt confirmation window. Explicit verdicts need no delay.
const SETTLE_MS = 5000
const MAX_TRACKED = 256

export function completionEvents(onInferred: (event: Done) => void) {
  const activatedAt = Date.now()
  const panes = new Map<string, Evidence>()
  const pending = new Map<string, { timer: NodeJS.Timeout, evidence: Evidence }>()
  const vetoed = new Map<string, number>()
  let evictedVeto = -Infinity
  let evictedReceipt = -Infinity
  let evictedStart = -Infinity

  function cancel(id: string | undefined) {
    if (id === undefined) return
    clearTimeout(pending.get(id)?.timer)
    pending.delete(id)
  }

  function veto(id: string, startedAt: number) {
    vetoed.set(id, startedAt)
    if (vetoed.size > MAX_TRACKED) {
      const [oldId, oldStamp] = vetoed.entries().next().value!
      vetoed.delete(oldId)
      // Beyond the bounded history, decline ambiguous old stamps.
      evictedVeto = Math.max(evictedVeto, oldStamp)
    }
  }

  function infer(id: string, evidence: Evidence) {
    if (pending.has(id)) return
    if (pending.size >= MAX_TRACKED) {
      const oldest = pending.entries().next().value!
      oldest[1].evidence.worked = false
      cancel(oldest[0])
    }
    const timer = setTimeout(() => {
      pending.delete(id)
      evidence.worked = false
      onInferred({ type: 'done', id, outcome: 'success' })
    }, SETTLE_MS).unref()
    evidence.provisionalId = id
    pending.set(id, { timer, evidence })
  }

  function observe(event: Status, hasBuddy = true): Done | null {
    const { paneKey, receivedAt, sessionId, mainAgent: main } = event
    if (!paneKey || !Number.isFinite(receivedAt) || (main && !Number.isFinite(main.stateStartedAt))) return null
    const previous = panes.get(paneKey)
    const switched = !!(previous?.sessionId && sessionId && previous.sessionId !== sessionId)
    const sameLead = previous && main && !switched &&
      previous.state === main.state && previous.startedAt === main.stateStartedAt
    const doneId = main?.state === 'done' ? key('done', paneKey, main.stateStartedAt) : undefined

    // A confirmed earlier turn may arrive after a newer one started. Apply its durable id
    // independently, without moving the live pane backwards or borrowing its work evidence.
    const explicit = main?.outcome === 'success' || main?.outcome === 'failure' || main?.outcome === 'cancellation' ? main.outcome : undefined
    if (doneId && main?.outcome !== undefined) {
      const candidate = pending.get(doneId)
      if (candidate) candidate.evidence.worked = false
      cancel(doneId)
      if (!explicit || (sameLead && previous.outcome && previous.outcome !== explicit)) veto(doneId, main.stateStartedAt)
      if (sameLead) {
        previous.worked = false
        previous.outcome = explicit
      }
    }
    const eligibleStamp = doneId && main && !vetoed.has(doneId) && main.stateStartedAt > evictedVeto
    const confirmed: Done | null = eligibleStamp && event.state === 'done' && explicit ?
      { type: 'done', id: doneId, outcome: explicit } : null
    if (previous) {
      if (receivedAt < previous.receivedAt) return confirmed
      previous.receivedAt = receivedAt
      if (main && main.stateStartedAt < previous.startedAt) return confirmed
    }
    if (!previous && (receivedAt <= evictedReceipt || (main && main.stateStartedAt <= evictedStart))) return confirmed

    // With no main record the aggregate state could belong entirely to children.
    // A change of session also ends any inference based on the former session.
    const stillDone = previous?.state === 'done' && main?.state === 'done'
    if (previous && (!main || switched || (stillDone && (main.outcome !== undefined || event.state !== 'done'))))
      cancel(previous.provisionalId)
    const advanced = main && (!previous || main.stateStartedAt > previous.startedAt)
    const evidence: Evidence = sameLead ? previous : {
      receivedAt, sessionId: sessionId ?? previous?.sessionId,
      startedAt: main?.stateStartedAt ?? previous?.startedAt ?? -Infinity,
      state: main?.state, provisionalId: stillDone && !switched ? previous.provisionalId : undefined,
      worked: !!advanced && receivedAt >= activatedAt && (main.state === 'working' ||
        (!!previous?.worked && !switched && previous.state !== 'done')),
    }
    evidence.receivedAt = receivedAt
    evidence.sessionId = sessionId ?? evidence.sessionId
    panes.delete(paneKey)
    panes.set(paneKey, evidence)
    if (panes.size > MAX_TRACKED) {
      const [oldKey, old] = panes.entries().next().value!
      panes.delete(oldKey)
      cancel(old.provisionalId)
      evictedReceipt = Math.max(evictedReceipt, old.receivedAt)
      evictedStart = Math.max(evictedStart, old.startedAt)
    }
    if (!doneId || !main) return null
    if (explicit) evidence.outcome = explicit
    if (!eligibleStamp || evidence.outcome || (!hasBuddy && event.state === 'done')) evidence.worked = false
    if (event.state !== 'done') cancel(doneId)
    else if (eligibleStamp && evidence.outcome) return { type: 'done', id: doneId, outcome: evidence.outcome }
    else if (evidence.worked && main.stateStartedAt >= activatedAt) infer(doneId, evidence)
    return null
  }

  function dispose() {
    for (const { timer } of pending.values()) clearTimeout(timer)
    pending.clear()
    panes.clear()
    vetoed.clear()
  }
  return { observe, dispose }
}

export const workspaceEvent = (event: PluginEvents['workspace.created']): GameEvent | null =>
  event.kind === 'worktree' ? { type: 'workspace', id: key('workspace', event.workspaceId) } : null

export function tokensEvent(rows: {agent: string, sessionId: string, hostId: string, totalTokens: number}[]): GameEvent {
  const sessions = rows.filter(row => row.sessionId && Number.isSafeInteger(row.totalTokens) && row.totalTokens >= 0)
    .map(row => ({id: key('session', row.hostId, row.agent, row.sessionId), total: row.totalTokens}))
  return { type: 'tokens', sessions }
}
