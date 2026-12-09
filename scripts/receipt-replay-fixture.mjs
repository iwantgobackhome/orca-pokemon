// Offline fixture. Auth uses a real local RSA key, the production JWT verifier,
// and the production Firestore device parser. Only their upstream responses are fixtures.
import { createWorker } from '../server/src/index'
import { activeSaveDevice, createVerifier } from '../server/src/firebase'
import { catalog, grant } from '../server/src/receipts'
import { createGame, transition } from '../src/engine/index.ts'
import { addPokemon } from '../src/engine/progression.ts'
import { receiptContext } from '../src/engine/odds.ts'
import { recordTool, toolGroups } from '../src/engine/tools.ts'
import { gate, replayBirth } from '../src/engine/receipts.ts'
import { slotOf, slotMs } from '../src/engine/receipt-types.ts'
export const bindings = { FIREBASE_PROJECT_ID: 'receipt-spike', RECEIPT_KEY: '12'.repeat(32) }
const owner = 'benchmark-trainer'
export function workload(keys = bindings) {
  const last = slotOf(Date.now()) - 1,
    profiles = {}
  for (const mode of ['repeat', 'churn']) {
    const rows = []
    for (let i = 0; i < 72; i++) {
      const slot = last - 71 + i,
        at = slot * slotMs
      const state = transition(createGame(at), { type: 'starter', speciesId: 7 }, catalog, at, () => 0.5)
      for (const id of [4, 25]) addPokemon(state, id, 70, at, undefined, false, () => 0.5)
      state.counters.tools = 501
      state.league = { badges: 2, eliteWins: 0, clears: 0 }
      state.anonymous = { wins: 1, losses: 0, coordinates: 5 }
      state.successStreak = 5
      for (let j = 0; j < 20 + (mode === 'churn' ? i : 0); j++) recordTool(state, toolGroups[j % 6])
      const source = {
        kind: 'wild',
        owner,
        at,
        index: 0,
        context: receiptContext(state, at),
        seed: grant(keys, owner, 'wild', slot)
      }
      while (true) {
        const roll = gate(source)
        if (roll.encounter && !roll.ambush) break
        source.index++
      }
      rows.push({ source, birth: replayBirth(source, catalog), caughtAt: at + 1000 })
    }
    profiles[mode] = rows
  }
  return profiles
}
let handler
export default {
  fetch(req, env, ctx) {
    handler ??= createWorker(
      createVerifier(async () => Response.json({ keys: [JSON.parse(env.PUBLIC_JWK)] })),
      undefined,
      (project, uid, token, device) =>
        activeSaveDevice(project, uid, token, device, async () =>
          Response.json({ fields: { deviceId: { stringValue: 'bench-pc' } } })
        )
    )
    return handler.fetch(req, env, ctx)
  }
}
