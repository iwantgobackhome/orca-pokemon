import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import index from '../data/regional-art.json' with {type:'json'}
import sources from '../data/regional-art-sources.json' with {type:'json'}

const root = new URL('../', import.meta.url)
const regions = new Set(['alola', 'galar', 'hisui', 'paldea'])
const excluded = new Set(['totem', 'gmax', 'cap', 'starter'])
const folders = {
  dex:'dex', dexShiny:'dex-shiny', battle:'battle', back:'battle-back',
  shiny:'battle-shiny', shinyBack:'battle-back-shiny',
}

test('regional art IDs and species match every eligible form in the source CSV', async () => {
  const csv = await readFile(new URL('data/source/pokemon.csv', root), 'utf8')
  const expected = []
  for (const line of csv.trim().split(/\r?\n/).slice(1)) {
    const [id, identifier, speciesId] = line.split(',')
    const parts = identifier.split('-')
    const region = parts.find(part => regions.has(part))
    if (!region || parts.some(part => excluded.has(part))) continue
    expected.push(id)
    assert.equal(index[id]?.identifier, identifier)
    assert.equal(index[id].speciesId, Number(speciesId))
    assert.equal(index[id].region, region)
  }
  assert.deepEqual(new Set(Object.keys(index)), new Set(expected))
  assert.deepEqual(Object.keys(sources.forms), Object.keys(index))
})

test('each regional form ships its indexed portraits, battle views, posters and available desk sprites', async () => {
  for (const [id, {panel, desk}] of Object.entries(index)) {
    const record = sources.forms[id]
    const paths = []
    for (const [key, folder] of Object.entries(folders)) {
      const isPortrait = folder.startsWith('dex')
      const path = `sprites/${folder}/forms/${id}.${isPortrait ? 'png' : 'webp'}`
      assert.equal(panel[key], path)
      paths.push(path)
      if (!isPortrait) paths.push(path.replace('.webp', '-still.webp'))
    }
    for (const [key, suffix] of Object.entries({battle:'', back:'-back', shiny:'-shiny', shinyBack:'-shiny-back'})) {
      if (desk?.[key]) {
        assert.equal(desk[key], `pets/battle-forms/${id}${suffix}.webp`)
        paths.push(desk[key])
      } else {
        assert.ok(record.deskFallback[key], `Missing fallback reason for ${id} ${key}`)
      }
    }
    assert.deepEqual(new Set(paths), new Set(Object.keys(record.outputs)))
    for (const path of paths) {
      const data = await readFile(new URL(path, root))
      assert.equal(createHash('sha256').update(data).digest('hex'), record.outputs[path], path)
      if (path.endsWith('.png')) {
        assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', path)
        assert.ok(data.readUInt32BE(16) <= 160 && data.readUInt32BE(20) <= 160, path)
        assert.equal(data[25], 3, path) // indexed colour
      } else {
        assert.equal(data.toString('ascii', 8, 12), 'WEBP', path)
        assert.equal(data.readUInt32LE(4) + 8, data.length, path)
        if (path.startsWith('sprites/') && !path.endsWith('-still.webp')) {
          // Animated WebP stores its canvas dimensions minus one in the VP8X header.
          assert.equal(data.toString('ascii', 12, 16), 'VP8X', path)
          assert.ok(data[20] & 0x02, path)
          const width = 1 + data.readUIntLE(24, 3), height = 1 + data.readUIntLE(27, 3)
          assert.ok(Math.max(width, height) >= 128, `Low-resolution regional battle animation: ${path}`)
        }
      }
    }
    for (const [normal, shiny] of [['dex','dexShiny'], ['battle','shiny'], ['back','shinyBack']]) {
      assert.notEqual(record.outputs[panel[normal]], record.outputs[panel[shiny]], id)
    }
  }
})
