import assert from 'node:assert/strict'
import { lstat, readFile, readdir } from 'node:fs/promises'
import test from 'node:test'

const root = new URL('../', import.meta.url)
const catalog = JSON.parse(await readFile(new URL('data/pokedex.json', root), 'utf8'))

test('nine Korean starter family bundles have regular files, the native preset manifest and an 8 × 9 WebP sheet', async () => {
  for (const species of catalog.slice(0, 9)) {
    const bundle = new URL('pets/' + species.id + '.codex-pet/', root)
    assert.deepEqual((await readdir(bundle)).sort(), ['pet.json', 'spritesheet.webp'])
    for (const name of ['pet.json', 'spritesheet.webp']) assert.ok((await lstat(new URL(name, bundle))).isFile())
    const json = await readFile(new URL('pet.json', bundle))
    assert.ok(json.length <= 65536)
    assert.deepEqual(JSON.parse(json), {
      id: 'orca-pokemon-' + species.id, displayName: species.name,
      description: '포켓몬 도감 동행 · ' + species.name, spritesheetPath: 'spritesheet.webp',
    })
    const b = await readFile(new URL('spritesheet.webp', bundle))
    assert.equal(b.toString('ascii', 0, 4), 'RIFF')
    assert.equal(b.readUInt32LE(4) + 8, b.length)
    assert.equal(b.toString('ascii', 8, 12), 'WEBP')
    assert.ok(b.length <= 64 * 1024 * 1024)
    assert.equal(b.toString('ascii', 12, 16), 'VP8X')
    assert.equal(b[20] & 0x12, 0x10, 'static spritesheet with alpha')
    assert.equal(b.readUIntLE(24, 3) + 1, 8 * 192)
    assert.equal(b.readUIntLE(27, 3) + 1, 9 * 208)
  }
})
