// Read-only preflight against the installed release. Run manually with its resources directory.
import assert from 'node:assert/strict'
import { lstat, readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const resources = process.argv[2]
if (!resources) throw new Error('Orca 1.4.274의 resources 경로가 필요합니다.')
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
for (let id = 1; id <= 9; id++) {
  const bundle = fileURLToPath(new URL('../pets/' + id + '.codex-pet/', import.meta.url))
  const manifest = path.join(bundle, 'pet.json')
  const info = await lstat(manifest)
  assert.ok(info.isFile() && info.size <= 65536)
  const parsed = importer.defaults(importer.schema.parse(JSON.parse(await readFile(manifest, 'utf8'))))
  const { sheetSrc, sheetClass } = await importer.sheet(parsed, bundle)
  assert.equal(sheetClass.mimeType, 'image/webp')
  const sprite = await importer.sprite(parsed, sheetSrc)
  assert.deepEqual([sprite.frameWidth, sprite.frameHeight, sprite.columns, sprite.rows, sprite.defaultAnimation],
    [192, 208, 8, 9, 'idle'])
  assert.deepEqual(JSON.parse(JSON.stringify(sprite.animations)), presets.CODEX_PET_ANIMATIONS)
}
console.log('Orca 1.4.274 가져오기 사전 검사 통과 · 9종 · 사용자 설정 쓰기 0회')
