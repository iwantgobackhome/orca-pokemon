import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import { inflateSync } from 'node:zlib'
import { captureChance, createGame, speciesCaptureChance, transition } from '../src/engine/index.ts'
import { dexPage, snapshot } from '../src/host/catalog.ts'
import { dexEvolution } from '../src/host/dex-evolution.ts'
import { pageQuery, playerAction } from '../src/host/requests.ts'
import { assertCaught } from './capture-assertions.mjs'
import abilities from '../data/abilities.json' with { type: 'json' }

const catalog = JSON.parse(await readFile(new URL('../data/pokedex.json', import.meta.url), 'utf8'))
const at = id => catalog[id - 1]
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, a + ' ≠ ' + b)

test('all default species retain their original ability slots and choose the first supported ordinary or hidden slot', async () => {
  const csv = async name => (await readFile(new URL('../data/source/'+name+'.csv',import.meta.url),'utf8'))
    .trimEnd().split(/\r?\n/).slice(1).map(line=>line.split(','))
  const defaults = new Map((await csv('pokemon')).filter(r=>r.at(-1)==='1').map(r=>[r[0],Number(r[2])]))
  const keys = new Map((await csv('abilities')).map(([id,key])=>[id,key]))
  const korean = new Map((await csv('ability_names')).filter(r=>r[1]==='3').map(([id,,name])=>[keys.get(id),name]))
  const slots = new Map()
  for (const [pokemon,id,hidden,slot] of await csv('pokemon_abilities')) {
    const species = defaults.get(pokemon)
    if (!species) continue
    if (!slots.has(species)) slots.set(species,[])
    slots.get(species).push({key:keys.get(id),hidden:hidden==='1',slot:Number(slot)})
  }
  korean.set('special-order','특상')
  assert.equal(Object.keys(abilities.names).length,106)
  for (const [key,name] of Object.entries(abilities.names)) {
    assert.equal(name,korean.get(key))
    assert.match(name,/^[가-힣]+$/)
  }
  assert.deepEqual(Object.keys(abilities.species).map(Number),catalog.map(s=>s.id))
  for (const {id} of catalog) {
    const row = abilities.species[id]
    assert.deepEqual(row.slots,slots.get(id).sort((a,b)=>a.slot-b.slot))
    const supported = row.slots.filter(s=>Object.hasOwn(abilities.names,s.key))
    assert.equal(row.battle,(supported.find(s=>!s.hidden) ?? supported[0])?.key ?? null)
  }
  assert.equal(Object.values(abilities.species).filter(s=>s.battle).length,806)
})

test('one complete Korean identity and validated local data row for every national number', () => {
  assert.equal(catalog.length, 1025)
  assert.equal(new Set(catalog.map(s => s.name)).size, 1025)
  assert.equal(new Set(catalog.map(s => s.en)).size, 1025)
  const types = new Set('grass poison fire flying water bug normal electric ground fairy fighting psychic rock steel ice ghost dragon dark'.split(' '))
  for (const [index, s] of catalog.entries()) {
    assert.equal(s.id, index + 1)
    assert.match(s.name, /[가-힣]/)
    assert.ok(s.types.length >= 1 && s.types.length <= 2 && s.types.every(t => types.has(t)))
    assert.ok(s.generation >= 1 && s.generation <= 9)
    assert.ok(Number.isInteger(s.captureRate) && s.captureRate >= 0 && s.captureRate <= 255)
    assert.equal(s.special, s.sublegendary || s.legendary || s.mythical)
  }
  assert.equal(catalog.filter(s => s.special).length, 105)
  assert.deepEqual([1, 83, 865, 1025].map(id => at(id).name), ['이상해씨', '파오리', '창파나이트', '복숭악동'])
  assert.equal(at(793).sublegendary, true)
  assert.equal(at(809).mythical, true)
  assert.equal(at(888).legendary, true)
  assert.equal(at(25).special, false)
})

test('all 1,025 unpadded PNG files decode to complete indexed pixel rows', async () => {
  const dir = new URL('../sprites/dex/', import.meta.url)
  const names = (await readdir(dir, {withFileTypes:true})).filter(entry => entry.isFile()).map(entry => entry.name)
  assert.deepEqual(new Set(names), new Set(catalog.map(s => s.id + '.png')))
  for (const name of names) {
    const b = await readFile(new URL(name, dir))
    assert.equal(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', name)
    const width = b.readUInt32BE(16), height = b.readUInt32BE(20)
    assert.ok(width > 0 && height > 0, name)
    const bits = b[24], channels = [1, 0, 3, 1, 2, 0, 4][b[25]]
    assert.ok(channels > 0 && b[28] === 0, name)
    const chunks = []
    let pos = 8
    let ended = false
    while (pos < b.length) {
      const len = b.readUInt32BE(pos), type = b.toString('ascii', pos + 4, pos + 8)
      if (type === 'IDAT') chunks.push(b.subarray(pos + 8, pos + 8 + len))
      if (type === 'IEND') ended = true
      pos += len + 12
    }
    assert.ok(ended && pos === b.length, name)
    assert.equal(inflateSync(Buffer.concat(chunks)).length, height * (1 + Math.ceil(width * channels * bits / 8)), name)
  }
})

test('all species-level evolution edges match pinned canonical parents, including forks and late additions', async () => {
  const input = await readFile(new URL('../data/source/pokemon_species.csv', import.meta.url), 'utf8')
  const lines = input.trim().split(/\r?\n/)
  const fields = lines.shift().split(',')
  const canonical = lines.map(line => line.split(',')).filter(row => row[fields.indexOf('evolves_from_species_id')])
    .map(row => [Number(row[fields.indexOf('evolves_from_species_id')]), Number(row[fields.indexOf('id')])])
  const actual = catalog.flatMap(s => [...new Set(s.evolvesTo.map(rule => rule.to))].map(to => [s.id, to]))
  assert.equal(actual.length, 484)
  assert.deepEqual(actual.sort(), canonical.sort())
  assert.equal(at(133).evolvesTo.length, 8)
  assert.deepEqual(at(123).evolvesTo.map(s => s.to), [212, 900])
  assert.deepEqual(at(206).evolvesTo.map(s => s.to), [982])
  assert.ok(at(173).baseStage && !at(35).baseStage)
  assert.equal(at(1).evolvesTo[0].level, 16)
  assert.equal(at(634).evolvesTo[0].level, 64)
  for (const [file, digest] of Object.entries({
    pokemon_species: 'e66e2eeb25fd3836b0ebab6bf87bbf01960aa3c0555e2bac495fa8393c5e0c45',
    pokemon_evolution: 'a7a57fe79c076264e4895c889a736114ee57061d539ead236d8ab2e9ac3a5efa',
    egg_groups: '71c825ac27eab7a08d8d42d2c9726276f167e3f6a22d4747598c6838c8d9680e',
    pokemon_egg_groups: 'a49e707ed5eb26fd27233ce2699ae336ca1c445b66b02fd653e9a06fee9e3c5a',
    pokemon: 'eb8a7f59134bf3763a0f3072a7794cb097413e6f6027c380a92dd8d63082ab80',
    pokemon_stats: 'fa2c44263a3706468682fefc3e0b3c4f5487fe9febed7d4ebcd6939c34b16aa8',
  })) {
    const data = await readFile(new URL('../data/source/' + file + '.csv', import.meta.url), 'utf8')
    // Git for Windows may check text files out with CRLF.
    assert.equal(createHash('sha256').update(data.replaceAll('\r\n', '\n')).digest('hex'), digest)
  }
})

test('trade evolution flags and required partners match every trade method in the pinned CSV', async () => {
  const csv = await readFile(new URL('../data/source/pokemon_evolution.csv', import.meta.url), 'utf8')
  const [header, ...rows] = csv.trim().split(/\r?\n/).map(line => line.split(','))
  const targets = new Map()
  for (const row of rows) {
    if (row[header.indexOf('evolution_trigger_id')] !== '2') continue
    const partner = row[header.indexOf('trade_species_id')]
    targets.set(Number(row[header.indexOf('evolved_species_id')]), partner ? Number(partner) : undefined)
  }
  const tradeEdges = catalog.flatMap(s => s.evolvesTo.filter(rule => rule.trade))
  assert.equal(tradeEdges.length, 27)
  assert.deepEqual(new Set(tradeEdges.map(rule => rule.to)), new Set(targets.keys()))
  for (const { evolvesTo } of catalog) {
    for (const rule of evolvesTo) {
      assert.equal(rule.trade, targets.has(rule.to) && !(rule.to === 199 && rule.toForm) ? true : undefined)
      assert.equal(rule.tradeWith, targets.get(rule.to))
    }
  }
})

test('dex evolution starts at the family root, including baby roots with higher national numbers', () => {
  const state = createGame(0)
  state.dex = { 1:'caught', 2:'seen', 3:'seen', 25:'caught' }
  const bulb = dexEvolution(state, catalog, 3)
  assert.deepEqual([bulb.speciesId, bulb.name, bulb.seen], [1, '이상해씨', 'caught'])
  const [ivy] = bulb.branches
  const [venus] = ivy.target.branches
  assert.deepEqual([ivy.conditions, ivy.target.speciesId, ivy.target.seen], [['Lv. 16'], 2, 'seen'])
  assert.deepEqual([venus.conditions, venus.target.speciesId, venus.target.branches], [['Lv. 32'], 3, []])
  const pichu = dexEvolution(state, catalog, 25)
  assert.deepEqual([pichu.speciesId, pichu.seen, pichu.name], [172, null, null])
  const [pika] = pichu.branches
  assert.deepEqual([pika.target.name, pika.conditions], ['피카츄', ['친밀도 220']])
  const [raichu] = pika.target.branches
  assert.deepEqual([raichu.target.name, raichu.conditions, raichu.originalItem], [null, ['Lv. 20 · 친밀도 80'], '천둥의돌'])
  assert.deepEqual(dexEvolution(state, catalog, 128).branches, [])
})

test('dex evolution lists all eight Eevee branches from any stage with undiscovered names masked', () => {
  const state = createGame(0)
  state.dex = {133:'caught', 135:'seen'}
  const root = dexEvolution(state, catalog, 135)
  assert.equal(root.speciesId, 133)
  assert.deepEqual(root.branches.map(b => b.target.speciesId), [134,135,136,196,197,470,471,700])
  assert.deepEqual(root.branches.map(b => b.target.name), [null,'쥬피썬더',null,null,null,null,null,null])
  assert.deepEqual(root.branches[0].conditions, ['Lv. 20 · 친밀도 80'])
  assert.deepEqual(root.branches[3].conditions, ['친밀도 160'])
  assert.ok(root.branches.every(b => !b.target.branches.length))
})

test('dex evolution offers trade as an alternative and masks unseen partners and forms', () => {
  const state = createGame(0)
  const kadabra = dexEvolution(state, catalog, 64).branches[0].target
  assert.deepEqual(kadabra.branches[0].conditions, ['Lv. 20 · 친밀도 80', '교환'])
  const trade = id => dexEvolution(state, catalog, id).branches[0].conditions
  assert.deepEqual(trade(588), ['Lv. 20 · 친밀도 80', '???와 교환'])
  assert.equal(dexEvolution(state, catalog, 670).branches[0].target.excludedForm, undefined)
  state.dex = {588:'caught', 616:'seen', 670:'seen'}
  assert.deepEqual(trade(588), ['Lv. 20 · 친밀도 80', '쪼마리와 교환'])
  assert.deepEqual(trade(616), ['Lv. 20 · 친밀도 80', '딱정곤과 교환'])
  const floette = dexEvolution(state, catalog, 670).branches[0].target
  assert.equal(floette.excludedForm, '영원의꽃')
  assert.deepEqual(floette.branches[0].conditions, ['Lv. 20 · 친밀도 80'])
})

test('all six base stats match the default Pokémon for every species in the pinned CSVs', async () => {
  const csv = async name => (await readFile(new URL('../data/source/' + name + '.csv', import.meta.url), 'utf8'))
    .trim().split(/\r?\n/).slice(1).map(line => line.split(','))
  const defaults = (await csv('pokemon')).filter(row => row[7] === '1')
  const byPokemon = new Map()
  for (const [pokemonId, statId, base] of await csv('pokemon_stats')) {
    if (!byPokemon.has(pokemonId)) byPokemon.set(pokemonId, [])
    byPokemon.get(pokemonId)[Number(statId) - 1] = Number(base)
  }
  assert.equal(defaults.length, catalog.length)
  for (const [pokemonId, , speciesId] of defaults) {
    const stats = at(Number(speciesId)).stats
    assert.equal(stats.length, 6)
    assert.ok(stats.every(n => Number.isInteger(n) && n >= 1 && n <= 255))
    assert.deepEqual(stats, byPokemon.get(pokemonId), speciesId)
  }
})

test('species capture examples, capped rates, and both separately selected Minior forms', () => {
  for (const [id, rate, ball, great] of [[1, 45, .185, .2775], [25, 190, .62, .93],
    [129, 255, .815, .95], [150, 3, .059, .0885], [899, 45, .185, .2775]]) {
    assert.equal(at(id).captureRate, rate)
    near(captureChance(rate, 'ball', 1), ball)
    near(captureChance(rate, 'greatBall', 1), great)
  }
  assert.deepEqual(at(774).forms, [{ name: '유성의 모습', captureRate: 30 }, { name: '코어의 모습', captureRate: 255 }])
  near(speciesCaptureChance(at(774), 'ball'), (.14 + .815) / 2)
  near(speciesCaptureChance(at(774), 'greatBall'), (.21 + .95) / 2)
  near(captureChance(3, 'greatBall', 1.5), .13275)
  near(captureChance(255, 'ball', 1.5), .95)
})

test('all dex entries and forms publish capped ball odds and a guaranteed Master Ball', () => {
  const state = createGame(0)
  const odds = { ballChance: 1, greatBallChance: 1.5, ultraBallChance: 2, quickBallChance: 3, quickBallRetryChance: 1 }
  let count = 0
  for (let offset = 0; offset < catalog.length; offset += 100) {
    const page = dexPage(state, catalog, 0, pageQuery({ offset, limit: 100 }))
    for (const row of page.rows) {
      const forms = row.forms ?? [row]
      assert.equal(row.masterBallChance, 1)
      for (const form of forms) assert.equal(form.masterBallChance, 1)
      for (const [field, multiplier] of Object.entries(odds)) {
        let total = 0
        for (const form of forms) {
          const levelMod = Math.max(.4, Math.min(1, 1 - .007 * (row.captureLevel - 5)))
          const expected = Math.min(.95, (.05 + .003 * form.captureRate) * multiplier) * levelMod * (row.captureLevel >= 11 ? .85 : 1)
          near(form[field], expected)
          total += expected
        }
        near(row[field], total / forms.length)
      }
      count++
    }
  }
  assert.equal(count, 1025)
})

test('host odds match all five real throws at all 51 timing stops on fresh and missed Minior forms', () => {
  const status = { status: 'local', message: '로컬', lastSyncedAt: null }
  const started = transition(createGame(0), { type: 'starter', speciesId: 4 }, catalog, 0, () => 0)
  const multipliers = { ball: 1, greatBall: 1.5, ultraBall: 2, quickBall: 3 }
  const allBalls = [...Object.keys(multipliers), 'masterBall'].sort()
  for (const formRoll of [0, .5]) {
    const rolls = [0, .999, 0, formRoll, .99]
    const fresh = transition(started, { type: 'tool', name: 'Read' }, [at(774)], 0, () => rolls.shift())
    assert.equal(fresh.encounter.captureRate, formRoll === 0 ? 30 : 255)
    Object.assign(fresh.items, { greatBall: 1, ultraBall: 1, masterBall: 1 })
    const attempt = (ball, timing) => playerAction({ type: 'throw', ball, timing, encounterId: fresh.encounter.id })
    const missed = transition(fresh, attempt('ball', 1), catalog, 0, () => .99)
    for (const state of [fresh, missed]) {
      const model = snapshot(state, catalog, status)
      const timed = snapshot(state, catalog, status, 1.23)
      const retry = state === missed
      assert.equal(model.state.encounter.hasThrown, retry)
      assert.deepEqual(model.state.items, state.items)
      assert.deepEqual(Object.keys(model.capture).sort(), allBalls)
      assert.deepEqual(Object.keys(model.captureByTiming).sort(), allBalls)
      for (const ball of allBalls) {
        const ring = model.captureByTiming[ball]
        assert.equal(ring.length, 51)
        assert.equal(model.capture[ball], ring[0])
        assert.equal(timed.capture[ball], ring[23])
        for (let i = 0; i <= 50; i++) {
          const timing = 1 + i / 100
          const base = .05 + .003 * state.encounter.captureRate
          const expected = ball === 'masterBall' ? 1 : Math.min(.95, base * (ball === 'quickBall' && retry ? 1 : multipliers[ball]) * timing) * .965
          near(ring[i], expected)
          const outcome = transition(state, attempt(ball, timing), catalog, 0, () => 0)
          assertCaught(state, outcome)
          assert.equal(outcome.lastResult.chance, ring[i])
        }
      }
    }
    assert.throws(() => attempt('unknownBall', 1), { code: 'invalid_params' })
    assert.throws(() => playerAction({ ...attempt('quickBall', 1), hasThrown: false }), { code: 'invalid_params' })
  }
})
