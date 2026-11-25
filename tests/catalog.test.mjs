import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import { inflateSync } from 'node:zlib'
import { captureChance, speciesCaptureChance } from '../src/engine/index.ts'

const catalog = JSON.parse(await readFile(new URL('../data/pokedex.json', import.meta.url), 'utf8'))
const at = id => catalog[id - 1]
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, a + ' ≠ ' + b)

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
  const names = await readdir(dir)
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
  const actual = catalog.flatMap(s => s.evolvesTo.map(rule => [s.id, rule.to]))
  assert.equal(actual.length, 484)
  assert.deepEqual(actual.sort(), canonical.sort())
  assert.equal(at(133).evolvesTo.length, 8)
  assert.deepEqual(at(123).evolvesTo.map(s => s.to), [212, 900])
  assert.deepEqual(at(206).evolvesTo.map(s => s.to), [982])
  assert.ok(at(173).baseStage && !at(35).baseStage)
  assert.equal(at(1).evolvesTo[0].level, 16)
  assert.equal(at(634).evolvesTo[0].level, 50)
  for (const [file, digest] of Object.entries({
    pokemon_species: 'e66e2eeb25fd3836b0ebab6bf87bbf01960aa3c0555e2bac495fa8393c5e0c45',
    pokemon_evolution: 'a7a57fe79c076264e4895c889a736114ee57061d539ead236d8ab2e9ac3a5efa',
  })) {
    const data = await readFile(new URL('../data/source/' + file + '.csv', import.meta.url), 'utf8')
    // Git for Windows may check text files out with CRLF.
    assert.equal(createHash('sha256').update(data.replaceAll('\r\n', '\n')).digest('hex'), digest)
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
