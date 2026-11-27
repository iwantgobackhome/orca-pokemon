// node tests/buddy-orca-1.4.274.mjs <resources> [--species 1,514,990] [--pets <output>]
import assert from 'node:assert/strict'
import { lstat, readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import vm from 'node:vm'

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  species: { type: 'string' }, pets: { type: 'string' },
} })
if (positionals.length !== 1) throw new Error('Orca 1.4.274의 resources 경로가 필요합니다.')
const [resources] = positionals
const pets = values.pets ?? fileURLToPath(new URL('../pets/', import.meta.url))
const ids = values.species === undefined ? Array.from({ length: 1025 }, (_, i) => i + 1)
  : values.species.split(',').map(value => {
    assert.match(value, /^[1-9]\d{0,3}$/, '도감 번호는 1~1025입니다.')
    assert.ok(Number(value) <= 1025, value)
    return Number(value)
  })
assert.equal(new Set(ids).size, ids.length, '도감 번호가 중복되었습니다.')
const archive = await readFile(path.join(resources, 'app.asar'))
const tree = JSON.parse(archive.toString('utf8', 16, 16 + archive.readUInt32LE(12)))
function entry(name) {
  const info = name.split('/').reduce((node, segment) => node.files[segment], tree)
  const start = 8 + archive.readUInt32LE(4) + Number(info.offset)
  return archive.toString('utf8', start, start + info.size)
}
assert.equal(JSON.parse(entry('package.json')).version, '1.4.274')
const main = entry('out/main/index.js')
function section(start, end) {
  const a = main.indexOf(start)
  const b = main.indexOf(end, a + start.length)
  assert.ok(a >= 0 && b > a, '설치된 가져오기 함수의 경계를 확인해 주세요.')
  return main.slice(a, b)
}
const unpacked = path.join(path.resolve(resources), 'app.asar.unpacked/out/main')
const require = createRequire(path.join(unpacked, 'index.js'))
const schemas = require('./chunks/schemas-9IiE8wG7.js')
// Evaluate only the shipped schema, defaults, image reader and path/frames validators.
// The Electron window, file chooser, registration, copying and settings mutation are outside these sections.
const source = 'var ' + section('_tn={width:192,height:208}', 'async function Atn(') +
  section('async function jtn(e)', 'function KN()') +
  ';({schema:wtn, defaults:xtn, sheet:Mtn, sprite:Dtn})'
const importer = vm.runInNewContext(source, {
  V: schemas, U: path, q: { readFile, lstat, stat }, Buffer,
  process: { platform: process.platform }, WN: Error,
})
const presets = require('../shared/pets/codex-pet-sprite-defaults.js')
async function verify(id) {
  const bundle = path.resolve(pets, id + '.codex-pet')
  const manifest = path.join(bundle, 'pet.json')
  const info = await lstat(manifest)
  assert.ok(info.isFile() && info.size <= 65536)
  const parsed = importer.defaults(importer.schema.parse(JSON.parse(await readFile(manifest, 'utf8'))))
  assert.equal(parsed.id, 'orca-pokemon-' + id)
  const { sheetSrc, sheetClass } = await importer.sheet(parsed, bundle)
  assert.equal(sheetClass.mimeType, 'image/webp')
  const sprite = await importer.sprite(parsed, sheetSrc)
  assert.deepEqual([sprite.frameWidth, sprite.frameHeight, sprite.columns, sprite.rows, sprite.defaultAnimation],
    [192, 208, 8, 9, 'idle'])
  assert.deepEqual(JSON.parse(JSON.stringify(sprite.animations)), presets.CODEX_PET_ANIMATIONS)
}
for (const id of ids) {
  try {
    await verify(id)
  } catch (cause) {
    throw new Error(id + '.codex-pet 가져오기 사전 검사 실패', { cause })
  }
}
console.log('Orca 1.4.274 가져오기 사전 검사 통과 · ' + ids.length + '종 · 사용자 설정 쓰기 0회')
