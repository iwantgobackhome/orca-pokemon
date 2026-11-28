import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { buddyBattle } from '../src/host/catalog.ts'

const root = new URL('../', import.meta.url)
const pets = new URL('pets/', root)
const catalog = JSON.parse(await readFile(new URL('data/pokedex.json', root), 'utf8'))
const numbers = Array.from({ length: 1025 }, (_, i) => i + 1)

test('battle artwork follows the current, caught member even when other species are owned', async () => {
  const game = {
    buddy: 'a', box: { a: {speciesId:8}, b: {speciesId:1025} },
    dex: {8:'caught', 1025:'caught'},
  }
  assert.deepEqual(await buddyBattle(game, 1025), {url:null})
  for (const [uid, id] of [['a', 8], ['b', 1025]]) {
    game.buddy = uid
    const bytes = await readFile(new URL('sprites/battle/' + id + '.webp', root))
    const {url} = await buddyBattle(game, id)
    assert.ok(url === 'data:image/webp;base64,' + bytes.toString('base64'), '#' + id)
  }
  game.dex[1025] = 'seen'
  assert.deepEqual(await buddyBattle(game, 1025), {url:null})
  game.buddy = 'missing'
  assert.deepEqual(await buddyBattle(game, 8), {url:null})
})

async function isolatedHost(t) {
  const dir = await mkdtemp(join(tmpdir(), 'pokemon-battle-host-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  await cp(new URL('src/', root), join(dir, 'src'), {recursive:true})
  await mkdir(join(dir, 'data'))
  const data = new URL('data/', root)
  const catalogs = (await readdir(data)).filter(name => name.endsWith('.json') && !name.endsWith('-sources.json'))
  await Promise.all(catalogs.map(name => cp(new URL(name, data), join(dir, 'data', name))))
  await cp(new URL('package.json', root), join(dir, 'package.json'))
  return {dir, host:await import(pathToFileURL(join(dir, 'src/host/catalog.ts')).href)}
}

test('an isolated host returns no battle URL for an absent or truncated local WebP', async t => {
  const {dir, host:{buddyBattle}} = await isolatedHost(t)
  const game = {buddy:'a', box:{a:{speciesId:8}}, dex:{8:'caught'}}
  const battle = join(dir, 'sprites/battle')
  await mkdir(battle, {recursive:true})
  assert.deepEqual(await buddyBattle(game, 8), {url:null})
  const bytes = await readFile(new URL('sprites/battle/8.webp', root))
  for (const bad of [Buffer.from('bad'), bytes.subarray(0, bytes.length - 1)]) {
    await writeFile(join(battle, '8.webp'), bad)
    assert.deepEqual(await buddyBattle(game, 8), {url:null})
  }
  await writeFile(join(battle, '8.webp'), bytes)
  assert.ok((await buddyBattle(game, 8)).url === 'data:image/webp;base64,' + bytes.toString('base64'))
})

test('shiny portraits require a shiny record or the matching live shiny encounter', async t => {
  const {dir, host:{sprite}} = await isolatedHost(t)
  const game = {dex:{8:'caught'}, encounter:null}
  const regular = join(dir, 'sprites/dex'), shiny = join(dir, 'sprites/dex-shiny')
  await mkdir(regular, {recursive:true})
  await mkdir(shiny)
  const normal = await readFile(new URL('sprites/dex/8.png', root))
  const variant = await readFile(new URL('sprites/dex/9.png', root))
  await writeFile(join(regular, '8.png'), normal)
  await writeFile(join(shiny, '8.png'), variant)
  const expected = {url:'data:image/png;base64,' + variant.toString('base64')}
  assert.deepEqual(await sprite(8), {url:'data:image/png;base64,' + normal.toString('base64')})
  assert.deepEqual(await sprite(8, true, game), {url:null})
  for (const encounter of [{speciesId:8, shiny:false}, {speciesId:9, shiny:true}]) {
    assert.deepEqual(await sprite(8, true, {...game, encounter}), {url:null})
  }
  assert.deepEqual(await sprite(8, true, {...game, encounter:{speciesId:8, shiny:true}}), expected)
  for (const mark of ['seen', 'caught']) {
    game.shinyDex = {8:mark}
    assert.deepEqual(await sprite(8, true, game), expected)
  }
  for (const bad of [Buffer.from('invalid!'), Buffer.alloc(96 * 1024 + 1)]) {
    await writeFile(join(shiny, '8.png'), bad)
    await assert.rejects(sprite(8, true, game), /포켓몬 그림/)
  }
  await rm(join(shiny, '8.png'))
  assert.deepEqual(await sprite(8, true, game), {url:null})
})

test('battle and idle variants follow the individual buddy, with an explicit fallback for missing shiny art', async t => {
  const {dir, host} = await isolatedHost(t)
  const game = {buddy:'sparkle', box:{sparkle:{speciesId:8, shiny:true}, normal:{speciesId:8}}, dex:{8:'caught'}, shinyDex:{8:'caught'}}
  for (const [folder, serve] of [['sprites/battle', host.buddyBattle], ['pets/panel-idle', host.buddySprite]]) {
    const normal = await readFile(new URL(folder + '/8.webp', root))
    const variant = await readFile(new URL(folder + '/9.webp', root))
    await mkdir(join(dir, folder), {recursive:true})
    await writeFile(join(dir, folder, '8.webp'), normal)
    game.buddy = 'sparkle'
    assert.deepEqual(await serve(game, 8), {url:null, shinyFallback:true})
    assert.deepEqual(await serve(game, 9), {url:null})
    const shiny = join(dir, folder + '-shiny')
    await mkdir(shiny)
    await writeFile(join(shiny, '8.webp'), Buffer.from('invalid'))
    assert.deepEqual(await serve(game, 8), {url:null, shinyFallback:true})
    await writeFile(join(shiny, '8.webp'), variant)
    assert.deepEqual(await serve(game, 8), {url:'data:image/webp;base64,' + variant.toString('base64')})
    game.buddy = 'normal'
    assert.deepEqual(await serve(game, 8), {url:'data:image/webp;base64,' + normal.toString('base64')})
  }
})

// Audited exceptions to default PMD Idle + Walk for this snapshot. Some species
// have PMD Idle only but also have a higher-priority 2D battle animation.
const exceptions = {
  'pokepets-2d': [514, 516, 520, 522, 523, 538, 558, 564, 565, 591, 592, 616, 618, 626],
  'showdown-2d': [668, 732, 733, 735, 756, 839, 866, 870, 999, 1001, 1002, 1003, 1008, 1020],
  'pmd-idle': [683, 929, 945, 990, 1021],
  'pokepets-3d': [765, 838, 893, 931, 942, 943, 944, 947, 949, 950, 954, 956, 973, 986],
  'pokeapi-3d': [993, 1014, 1022, 1023],
}

test('each national number selects one credited source with the correct provider, style and species path', async () => {
  const index = JSON.parse(await readFile(new URL('data/companion-sources.json', root), 'utf8'))
  assert.deepEqual(Object.keys(index.species), numbers.map(String))
  const csv = await readFile(new URL('data/source/pokemon_species.csv', root), 'utf8')
  const slugs = new Map(csv.trim().split(/\r?\n/).slice(1).map(line => line.split(',').slice(0, 2)))
  const assigned = new Map(Object.entries(exceptions).flatMap(([kind, ids]) => ids.map(id => [id, kind])))
  const bases = new Set()
  const counts = {}
  for (const id of numbers) {
    const entry = index.species[id]
    const kind = assigned.get(id) ?? 'pmd'
    const slug = slugs.get(String(id))
    assert.equal(entry.species, slug, '#' + id)
    assert.equal(entry.kind, kind, '#' + id)
    assert.ok(entry.artists.length && entry.artists.every(artist => typeof artist === 'string' && artist.trim()), '#' + id)
    const url = new URL(entry.base)
    assert.equal(url.href, 'https://' + url.hostname + url.pathname, entry.base)
    assert.ok(!bases.has(url.href), entry.base)
    bases.add(url.href)
    counts[kind] = (counts[kind] ?? 0) + 1
    if (kind === 'showdown-2d') {
      assert.equal(url.href, 'https://play.pokemonshowdown.com/sprites/gen5ani/' + slug.replaceAll('-', '') + '.gif')
    } else {
      assert.equal(url.hostname, 'raw.githubusercontent.com', entry.base)
      const [, owner, repo, revision, ...dirs] = url.pathname.split('/')
      assert.match(revision, /^[0-9a-f]{40}$/, entry.base)
      if (kind.startsWith('pmd')) {
        assert.deepEqual([owner, repo, ...dirs], ['PMDCollab', 'SpriteCollab', 'sprite', String(id).padStart(4, '0')])
        assert.equal(entry.creditsUrl, url.href + '/credits.txt')
        assert.ok(entry.licenses.length > 0, entry.base)
      } else if (kind.startsWith('pokepets-')) {
        const name = kind === 'pokepets-3d' ? slug + '-3d' : slug
        assert.deepEqual([owner, repo, ...dirs], ['dnnyngyen', 'codex-pokepets', 'pets', name, 'spritesheet.webp'])
      } else {
        assert.deepEqual([owner, repo, ...dirs], ['PokeAPI', 'sprites', 'sprites', 'pokemon', 'versions',
          'generation-ix', 'scarlet-violet', id + '.webp'])
      }
    }
    if (!kind.startsWith('pmd')) assert.match(entry.sha256, /^[0-9a-f]{64}$/, entry.base)
    if (kind === 'showdown-2d' || kind === 'pokeapi-3d') assert.ok(entry.frames > 1, entry.base)
  }
  assert.deepEqual(index.counts, counts)
  for (const [id, form] of [[592, 'frillish-male'], [668, 'pyroar-male'], [931, 'squawkabilly-green-plumage']]) {
    assert.equal(index.species[id].defaultPokemon, form)
  }
})

function assertNativeSheet(b, label) {
  assert.equal(b.toString('ascii', 0, 4), 'RIFF', label)
  assert.equal(b.readUInt32LE(4) + 8, b.length, label)
  assert.equal(b.toString('ascii', 8, 12), 'WEBP', label)
  const type = b.toString('ascii', 12, 16)
  if (type === 'VP8L') {
    assert.ok(b.readUInt32LE(16) >= 5, label)
    assert.equal(b[20], 0x2f, label)
    const bits = b.readUInt32LE(21)
    assert.equal(bits >>> 28, 1, label + ' must have alpha and version 0')
    assert.deepEqual([(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1], [1536, 1872], label)
  } else {
    assert.equal(type, 'VP8X', label)
    assert.equal(b.readUInt32LE(16), 10, label)
    assert.equal(b[20] & 0x12, 0x10, label + ' must have alpha and be static')
    assert.deepEqual([b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1], [1536, 1872], label)
  }
}

test('all 1,025 offline bundles have a Korean native preset manifest and a distinct static alpha WebP atlas', async () => {
  assert.deepEqual(catalog.map(s => s.id), numbers)
  const dirs = (await readdir(pets, { withFileTypes: true })).filter(d => d.name.endsWith('.codex-pet'))
  assert.deepEqual(new Set(dirs.map(d => d.name)), new Set(numbers.map(id => id + '.codex-pet')))
  assert.ok(dirs.every(d => d.isDirectory()))
  const images = new Map()
  for (const species of catalog) {
    const label = species.id + '.codex-pet'
    const bundle = new URL(label + '/', pets)
    assert.deepEqual((await readdir(bundle)).sort(), ['pet.json', 'spritesheet.webp'], label)
    const manifest = new URL('pet.json', bundle)
    const sheet = new URL('spritesheet.webp', bundle)
    const [manifestInfo, imageInfo] = await Promise.all([lstat(manifest), lstat(sheet)])
    assert.ok(manifestInfo.isFile() && manifestInfo.size <= 65536, label)
    assert.ok(imageInfo.isFile() && imageInfo.size <= 64 * 1024 * 1024, label)
    assert.deepEqual(JSON.parse(await readFile(manifest, 'utf8')), {
      id: 'orca-pokemon-' + species.id, displayName: species.name,
      description: '포켓몬 도감 동행 · ' + species.name, spritesheetPath: 'spritesheet.webp',
    }, label)
    const bytes = await readFile(sheet)
    assertNativeSheet(bytes, label)
    const digest = createHash('sha256').update(bytes).digest('hex')
    assert.ok(!images.has(digest), label + ' duplicates ' + images.get(digest))
    images.set(digest, label)
  }
})
