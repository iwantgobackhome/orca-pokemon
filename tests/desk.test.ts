import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mockHost, mountWorker } from 'orca/testing'
import * as workerModule from '../src/worker.ts'
import { deskBattleFeed } from '../src/host/desk.ts'
import { projection } from '../desk/bridge/view.mjs'
import { readCatalog } from '../src/host/catalog.ts'
import { createGame, transition } from '../src/engine/index.ts'
import { beginChallenge, listChallenges } from '../src/engine/battle/index.ts'
import { addPokemon } from '../src/engine/progression.ts'
import type { BattleEvent } from '../src/engine/battle/types.ts'
import { applyTurn, startBattle, toBattleView } from '../src/engine/battle/combat.ts'

test('the desk mirrors friend Mega forms and form events for the rear ally and front opponent', async () => {
  const catalog=await readCatalog(), game=createGame(Date.now()), desk=deskBattleFeed(catalog)
  const opponent={id:'peer',mode:'friend' as const,name:'친구',className:'트레이너',title:'친구 배틀',theme:'steel',
    look:{job:'backend',variant:1},lines:{greeting:'안녕',victory:'승리',defeat:'패배'}}
  const before=startBattle({id:'room',seed:3,ally:[{speciesId:448,level:50}],
    opponent:{...opponent,party:[{speciesId:678,form:'암컷',level:50}]}},catalog)
  before.ally.friendMega={keyStone:true,stones:[['z']]}
  before.foe.friendMega={keyStone:true,stones:[['mega']]}
  const turn=applyTurn(before,{ally:{type:'guard',mega:'z'},foe:{type:'guard',mega:'mega'}},catalog)
  desk.snapshot(game,[])
  desk.friendBattle('room',{type:'battle.turn',seq:1,phase:'turn',auto:false,active:0,submitted:false,warning:false,
    members:[],replacementSlots:[],warnAt:null,matchDeadline:null,deadline:30000,reconnectDeadline:{ally:null,foe:null},
    timeouts:{ally:0,foe:0},view:toBattleView(turn.state,catalog),events:turn.events})
  const frame=desk.snapshot(game,[]).battle!
  assert.equal(frame.ally.battleForm,10310)
  assert.equal(frame.foe.battleForm,10326)
  assert.deepEqual(frame.turn?.events.filter(e=>e.kind==='form').map(e=>('incoming' in e ? e.incoming : null)),
    turn.events.filter(e=>e.kind==='mega').map(e=>({speciesId:e.incoming!.speciesId,name:e.incoming!.name,
      level:50,hp:e.incoming!.hp,maxHp:e.incoming!.maxHp,shiny:false,battleForm:e.incoming!.megaArtId})))
})

test('a fresh desk connection skips dismissed results and restored battles have no transient turn', async () => {
  const at=Date.now(), catalog=await readCatalog(), desk=deskBattleFeed(catalog)
  const game=transition(createGame(at),{type:'starter',speciesId:4},catalog,at,()=>.2)
  for(const id of [25,7])addPokemon(game,id,15,at)
  game.party=Object.keys(game.box)
  const opponent=listChallenges(game,catalog,at).find(row=>row.available)
  assert.ok(opponent)
  const started=beginChallenge(game,opponent.id,catalog,at,7)
  assert.ok(started.battle)
  desk.publish(started,game,false)
  const intro=desk.snapshot(started,[]).battle
  assert.equal(intro?.phase,'intro')
  assert.match(intro?.trainer?.challengeLine ?? '',/승부를 걸어왔다!$/)
  assert.equal(intro?.trainer?.pose,'idle')
  const ended=structuredClone(started)
  Object.assign(ended.battle!,{seq:1,phase:'lost'})
  const future={kind:'prizeLoss',line:'포켓머니가 줄었어요.',coins:10}
  const shift = {kind:'shift',side:'foe',type:'ghost',line:'아르세우스, 고스트 타입으로 변했어요!'} as const
  const events=[shift,future as unknown as BattleEvent]
  desk.publish(ended,started,false,events)
  const closed={...game}
  desk.publish(closed,ended,false)
  assert.equal(desk.snapshot(closed,[],{latest:true}).battle,null)
  desk.publish(ended,started,false,events)
  const replay=desk.snapshot(ended,[])
  assert.equal(replay.battle?.trainer?.resultLine,started.battle.opponent.lines.victory)
  assert.deepEqual(replay.battle?.turn?.events,[{kind:shift.kind,line:shift.line},{kind:future.kind,line:future.line}])
  assert.deepEqual(JSON.parse(JSON.stringify(replay)),replay)
  desk.publish(ended,ended,true)
  assert.ok(!desk.snapshot(ended,[]).battle?.turn)
})

test('desk reads across midnight leave the signed save to the worker boundary timer', async t => {
  const midnight = new Date(2026, 10, 28).getTime()
  t.mock.timers.enable({apis:['Date', 'setTimeout', 'setInterval'], now:midnight-1000})
  const host = mockHost({results:{
    'agent.listSessions': {sessions:[], truncated:false}, 'workspace.list': {workspaces:[], truncated:false},
  }})
  const worker = await mountWorker(workerModule, {host})
  t.after(() => worker.deactivate())
  await worker.request('game.action', {type:'starter', speciesId:4})
  await t.waitFor(() => assert.ok(host.callsOf('agent.listSessions').length))
  const read = () => worker.request('desk.snapshot')
  assert.equal((await read()).research.length, 3)
  const raw = host.data().storage['pokemon.save.v1']
  t.mock.timers.setTime(midnight+15)
  assert.equal((await read()).research.length, 0)
  assert.equal(host.data().storage['pokemon.save.v1'], raw)
  t.mock.timers.tick(1)
  await t.waitFor(async () => assert.equal((await read()).research.length, 3))
  assert.equal(JSON.parse(String(host.data().storage['pokemon.save.v1'])).data.game.research.date, '2026-11-28')
  assert.deepEqual(worker.logs, [])
})

test('desk snapshot shows the live roster, normalized outcomes and a compact Korean game view', async t => {
  t.mock.method(Math, 'random', () => 0)
  const host = mockHost({ results: {
    'agent.listSessions': { sessions: [], truncated: false },
    'workspace.list': { workspaces: [{ id: 'private-workspace', kind: 'folder', name: 'private-name', path: 'private-path', branch: null, hostId: null, projectId: null, project: null }], truncated: false },
    'agents.list': { agents: [{ terminalId: 'private-pane', sessionId: 'private-session', title: 'private-title', state: 'working', stateStartedAt: 10, agent: 'codex' }] },
  } })
  const worker = await mountWorker(workerModule, { host })
  t.after(() => worker.deactivate())
  const read = () => worker.request('desk.snapshot')
  assert.deepEqual(await worker.request('desk.device'), {connected:false})
  const fresh = await read()
  assert.equal(fresh.lead, null)
  assert.equal(fresh.wild, null)
  assert.deepEqual(fresh.party, [])
  const [agent] = fresh.agents
  assert.ok(agent, JSON.stringify({ calls: host.calls, refusals: host.refusals }))
  assert.match(agent.id, /^[a-f0-9]{24}$/)
  assert.deepEqual(agent, { id: agent.id, state: 'working', changedAt: 10, kind: 'codex' })
  const status = { workspaceId: 'private-workspace', paneKey: 'private-key', terminalId: 'private-pane', sessionId: 'private-session' }
  for (const [state, time, expected] of [['blocked', 20, 'waiting-input'], ['waiting', 30, 'waiting-input'], ['done', 40, 'done'], ['done', 50, 'failed']] as const) {
    await worker.emit('agent.status.changed', { ...status, state, receivedAt: time, mainAgent: { state, stateStartedAt: time, ...(time === 50 ? { outcome: 'failure' } : {}) } })
    assert.deepEqual((await read()).agents, [{ ...agent, state: expected, changedAt: time,
      ...((expected === 'waiting-input' || expected === 'failed') && { focusable: true }) }])
  }
  await worker.emit('agent.status.changed', { ...status, state: 'working', receivedAt: 51, mainAgent: { state: 'working', stateStartedAt: 10 } })
  assert.equal((await read()).agents[0].state, 'failed')
  await worker.request('game.action', { type: 'starter', speciesId: 7 })
  await worker.hooks.fire('agent.tool.after', { agent: 'codex', workspaceId: null, tool: 'Read', input: {} })
  const game = await read()
  assert.equal(game.lead.name, '꼬부기')
  assert.equal(game.lead.level, 5)
  assert.deepEqual([game.lead.exp, game.lead.nextLevelExp], [0,44])
  assert.equal(game.lead.uid, (await worker.request('game.get')).state.buddy)
  assert.deepEqual(game.party, [game.lead])
  assert.equal(typeof game.lead.affection, 'number')
  assert.equal(game.wild.shiny, true)
  assert.equal(game.wild.name, '이상해씨')
  assert.ok(game.wild.leftMs > 0 && game.wild.leftMs <= 600000)
  assert.equal(typeof game.balls.masterBall, 'number')
  assert.ok(game.research.length > 0 && game.weather && game.timeOfDay && game.line)
  assert.doesNotMatch(JSON.stringify(game), /private-|tokenBaseline|recentTools|refreshToken|settings/)
  await assert.rejects(worker.request('desk.snapshot', { type: 'throw' }), /요청 값/)
})

test('only the USB worker can focus a current terminal from an anonymous workshop id', async t => {
  const terminalId = 'term_12345678-1234-4234-8234-123456789abc'
  const terminal = { terminalId, sessionId:'private-terminal-session', title:null, agent:'codex', state:'blocked', stateStartedAt:10 }
  const claude = { ...terminal, terminalId:'term_abcdef01-1234-4234-8234-123456789abc', sessionId:'private-claude-session', agent:'claude', state:'waiting' }
  const chat = { ...claude, terminalId:null, sessionId:'private-chat-session', agent:'gemini' }
  const host = mockHost({ results:{
    'agent.listSessions':{sessions:[], truncated:false},
    'workspace.list':{workspaces:[{id:'private-workspace',kind:'folder',name:'folder',path:'path',branch:null,hostId:null}],truncated:false},
    'agents.list':{agents:[terminal,claude,chat]},
    'terminal.focus':{focused:true},
  } })
  let focus: (id: string, stillCurrent: () => boolean) => Promise<boolean>
  const worker = await mountWorker({ deactivate:workerModule.deactivate, default:orca =>
    workerModule.activateWorker(orca, async () => ({ startLink(options) {
      focus = options.focusWorker
      return {stop:async () => {}, status:async () => ({connected:true})}
    } })) }, {host})
  t.after(() => worker.deactivate())
  const {agents} = await worker.request('desk.snapshot')
  const pane = agents.find(a => a.kind === 'codex')!, claudePane = agents.find(a => a.kind === 'claude')!
  const chatPane = agents.find(a => a.kind === 'gemini')!
  assert.equal(pane.state,'waiting-input')
  assert.equal(pane.focusable,true)
  assert.equal(claudePane.state,'waiting-input')
  assert.equal(claudePane.focusable,true)
  assert.equal(chatPane.focusable,undefined)
  assert.doesNotMatch(JSON.stringify(agents),/term_|private-/)
  await assert.rejects(worker.request('desk.focus',{id:pane.id}))
  const current = () => true
  for (const id of [chatPane.id,terminalId,'unknown']) assert.equal(await focus!(id,current),false)
  assert.equal(await focus!(pane.id,() => false),false)
  assert.deepEqual(host.callsOf('terminal.focus'),[])
  assert.equal(await focus!(pane.id,current),true)
  assert.equal(await focus!(claudePane.id,current),true)
  assert.deepEqual(host.callsOf('terminal.focus'),[{terminalId},{terminalId:claude.terminalId}])

  host.respond('agents.list',{agents:[chat]})
  assert.equal(await focus!(pane.id,current),false)
  host.respond('agents.list',{agents:[{...terminal,state:'working'}]})
  assert.equal(await focus!(pane.id,current),false)
  const event = {workspaceId:null,workspaceListId:'private-workspace',paneKey:'private-key',terminalId,state:'done' as const,receivedAt:20}
  await worker.emit('agent.status.changed',{...event,mainAgent:{state:'done',outcome:'failure',stateStartedAt:20}})
  host.respond('agents.list',{agents:[{...terminal,state:'done',stateStartedAt:20}]})
  assert.equal(await focus!(pane.id,current),true)
  host.respond('agents.list',{agents:[{...terminal,state:'done',stateStartedAt:21}]})
  assert.equal(await focus!(pane.id,current),false)
  assert.deepEqual(host.callsOf('terminal.focus'),[{terminalId},{terminalId:claude.terminalId},{terminalId}])
  assert.deepEqual(host.refusals,[])
})

test('desk polling drops closed panes, omits unknown host labels and leaves the save untouched', async t => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const host = mockHost({ results: {
    'workspace.list': { workspaces: [{ id: 'w', kind: 'folder', name: 'workspace label', path: 'host path', branch: null, hostId: null }], truncated: false },
    'agents.list': { agents: [{ terminalId: 't', title: 'private title', agent: 'private provider label', state: 'waiting', stateStartedAt: now }] },
    'agent.listSessions': { sessions: [], truncated: false },
  } })
  const worker = await mountWorker(workerModule, { host })
  t.after(() => worker.deactivate())
  const saved = structuredClone(host.data())
  const first = await worker.request('desk.snapshot')
  assert.equal(first.agents.length, 1)
  assert.equal(first.agents[0].kind, null)
  assert.equal(first.agents[0].state, 'waiting-input')
  const view = projection()(first, now + 60_000)
  assert.equal(view.scene, 'work')
  assert.equal(view.workers[0].focusable, true)
  assert.doesNotMatch(JSON.stringify(first), /private|host path|workspace label/)
  host.respond('agents.list', { agents: [] })
  t.mock.timers.setTime(now + 16_000)
  assert.deepEqual((await worker.request('desk.snapshot')).agents, [])
  assert.deepEqual(host.data(), saved)
})
