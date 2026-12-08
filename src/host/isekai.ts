import { open, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { floorPath, floorView, frames, maps, replay, risk, type GameState } from '../engine/index.ts'
import { megaForm } from '../engine/battle/mega.ts'
import { guidePageCounts, isGuideId } from '../engine/guides.ts'
import { evolutionRules } from '../engine/evolution.ts'
import { speciesById } from '../engine/isekai/maps.ts'
import { recentMoments } from '../engine/isekai/sim.ts'
import type { Footprint, Frame, IsekaiRun } from '../engine/isekai/contract.ts'
import { boundedInt, fields, identifier, invalidRequest, speciesId, trainingGuides } from './requests.ts'

const batchSize = 16
const assetRoot = new URL('../../', import.meta.url)
const chunkSize = 36 * 1024 // Multiple of three so the panel can join base64 chunks directly.
export const trainingRecordId = (r: IsekaiRun | Footprint) =>
  createHash('sha256').update([r.mapId, r.startedAt, r.seed].join('.')).digest('hex').slice(0, 24)

export function trainingSnapshot(game: GameState) {
  const training = game.isekai
  let firstStoneReady: boolean | null = null
  const unlockedAt = game.keyStone?.unlockedAt
  if (unlockedAt !== undefined && !training?.guideSeen?.includes('first-stone')) {
    const holders = Object.values(game.box).filter(p => p.megaStones?.length)
    const candidates = holders.filter(p => p.footprints?.some(f => f.stone && f.endedAt <= unlockedAt))
    const recipient = candidates.find(p => p.footprints?.some(f => f.stone && f.endedAt === unlockedAt)) ??
      (candidates.length === 1 ? candidates[0] : holders.length === 1 ? holders[0] : undefined)
    if (recipient?.megaStones?.some(stone => megaForm(recipient.speciesId, stone, recipient.form))) firstStoneReady = true
    else if (recipient && evolutionRules(speciesById.get(recipient.speciesId)!, recipient.form).length) firstStoneReady = false
  }
  return {
    runs: (training?.runs ?? []).map(r => ({
      id: trainingRecordId(r), uid: r.uid, mapId: r.mapId, name: maps[r.mapId].name, turns: r.turns, resting: r.resting,
      speciesId: r.launch?.speciesId ?? 1, revision: [r.turns, r.focus, r.inputs.length, r.inputs.at(-1)?.kind].join('.'),
    })),
    guideSeen: trainingGuides.filter(id => training?.guideSeen?.includes(id)),
    firstFaint: Object.values(training?.attempts ?? {}).some(count => count > 0),
    keyStone: !!game.keyStone, firstStoneReady, pendingChoice: training?.pendingChoice ?? null,
  }
}

export function trainingRestriction(game: GameState, uid: string) {
  if (game.box[uid].encrypted) return '암호화됨'
  if (game.buddy === uid) return '현재 동행'
  if (game.isekai?.runs.some(r => r.uid === uid)) return '수련 중'
  if (game.league?.roster?.includes(uid)) return '리그 도전 중'
  if (game.box[uid].pendingMegaClears || game.isekai?.pendingChoice?.uid === uid) return '메가스톤 선택 대기'
  const battle = game.battle
  if (battle && ['intro','turn'].includes(battle.phase) &&
      [battle.ally, battle.foe].some(team => team.members.some(p => p.uid === uid))) return '배틀 참가 중'
  return null
}

const summary = (f: Footprint) => ({ id: trainingRecordId(f), name: maps[f.mapId].name, outcome: f.outcome,
  startedAt: f.startedAt, endedAt: f.endedAt, floor: f.floor, turns: f.turns, speciesId: f.launch?.speciesId ?? 1 })

function page(record: IsekaiRun | Footprint, batch: Frame[]) {
  const floors = [...new Set(batch.map(f => f.floor))].map(n => ({
    ...floorView(record, n), path: floorPath(record.mapId, record.seed, n),
  }))
  return { frames: batch, floors, turns: record.turns }
}

export function trainingRead(game: GameState, method: string, input: unknown) {
  const playback = method === 'isekai.live' || method === 'isekai.replay'
  const params = fields(input, playback ? ['uid','id','from'] : method === 'isekai.destination' ? ['uid','id'] : ['uid'])
  const uid = identifier(params.uid)
  if (!Object.hasOwn(game.box, uid)) return invalidRequest()
  const member = game.box[uid]
  if (method === 'isekai.footprints') return (member.footprints ?? []).map(f => ({ ...summary(f), map: mapCard(f) })).reverse()
  const id = identifier(params.id)
  if (method === 'isekai.destination') {
    const record = game.isekai?.runs.find(r => r.uid === uid && trainingRecordId(r) === id) ??
      member.footprints?.find(f => trainingRecordId(f) === id)
    return record ? mapCard(record) : null
  }
  if (method === 'isekai.live') {
    const opening = !Object.hasOwn(params, 'from')
    const from = opening ? 0 : boundedInt(params.from, 0, Number.MAX_SAFE_INTEGER)
    const run = game.isekai?.runs.find(r => r.uid === uid && trainingRecordId(r) === id)
    if (!run || from > run.turns) return null
    if (opening) {
      const current = frames(run, run.turns, run.turns)
      const moments = recentMoments(run)
      // The current frame will append its own moment when it is painted.
      if (current[0]?.moment) moments.pop()
      return { ...page(run, current), recentMoments: moments }
    }
    return page(run, frames(run, from, from + batchSize - 1))
  }
  if (method !== 'isekai.replay') return invalidRequest()
  const from = boundedInt(params.from, 0, Number.MAX_SAFE_INTEGER)
  const footprint = member.footprints?.find(f => trainingRecordId(f) === id)
  if (!footprint || from > footprint.turns) return null
  const all = replay(footprint)
  const result = page(footprint, all.slice(from, from + batchSize))
  if (from > 0) return result
  // Each step fights the first opponent on the previous tile. This also counts
  // a final boss whose encounter message was replaced by the faint outcome.
  const opponents = new Set<string>()
  for (const frame of all.slice(0, -1)) {
    const foe = frame.enemies.find(e => e.pos[0] === frame.pos[0] && e.pos[1] === frame.pos[1])
    if (foe) opponents.add(foe.id)
  }
  return { ...result, summary: { ...summary(footprint), battles: opponents.size, stone: footprint.stone ?? null,
    moments: footprint.moments.slice(-30).map(m => ({ ...m, text: m.text.slice(0, 200) })) } }
}

// Both the arrival card and the archive show the map and risk of that departure.
function mapCard(record: IsekaiRun | Footprint) {
  const { id, name, difficulty, types, floors } = maps[record.mapId]
  const launch = record.launch ?? { speciesId:1, level:10, attempt:0 }
  return { id, name, difficulty, types, floors, risk: risk(launch,id,launch.attempt), terrain: floorView(record,1) }
}

// The frame may only accept data: images. Accept a bounded index instead of a file path.
export async function trainingImage(game: GameState, input: unknown) {
  const { kind } = fields(input, ['kind','id','page','part'])
  if (kind === 'symbol') {
    fields(input, ['kind'])
    const bytes = await readFile(new URL('sprites/mega/symbol.svg', assetRoot))
    if (bytes.length > 8192 || !bytes.toString('utf8', 0, 4).startsWith('<svg')) return invalidRequest()
    return { data: bytes.toString('base64'), parts: 1 }
  }
  let file: string, part = 0, limit: number
  if (kind === 'guide') {
    const { id } = fields(input, ['kind','id'])
    file = 'panel/guide/training-' + boundedInt(id, 1, 4) + '.webp'
    limit = chunkSize
  } else if (kind === 'feature-guide') {
    const { id, page } = fields(input, ['kind','id','page'])
    if (!isGuideId(id)) return invalidRequest()
    file = 'panel/guide/' + id + '-' + boundedInt(page, 1, guidePageCounts[id]) + '.webp'
    limit = chunkSize
  } else if (kind === 'atlas') {
    const params = fields(input, ['kind','id','part'])
    const id = speciesId(params.id)
    const owned = game.isekai?.runs.some(r => (r.launch?.speciesId ?? 1) === id) ||
      Object.values(game.box).some(p => p.footprints?.some(f => (f.launch?.speciesId ?? 1) === id))
    if (!owned) return invalidRequest()
    part = boundedInt(params.part, 0, 21)
    file = 'pets/' + id + '.codex-pet/spritesheet.webp'
    limit = 768 * 1024
  } else return invalidRequest()
  const handle = await open(new URL(file, assetRoot))
  try {
    const { size } = await handle.stat(), offset = part * chunkSize
    if (size < 12 || size > limit || offset >= size) return invalidRequest()
    const bytes = Buffer.alloc(Math.min(size - offset, chunkSize))
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, offset)
    if (bytesRead !== bytes.length || !part && (bytes.toString('ascii',0,4) !== 'RIFF' ||
        bytes.readUInt32LE(4) + 8 !== size || bytes.toString('ascii',8,12) !== 'WEBP')) return invalidRequest()
    return { data: bytes.toString('base64'), parts: Math.ceil(size / chunkSize) }
  } finally { await handle.close() }
}
