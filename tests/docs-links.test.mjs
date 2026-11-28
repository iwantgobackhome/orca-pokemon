import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))

// Cover project guides, including READMEs next to scripts and data. Generated
// firmware builds and package installations can contain their own vendor docs.
function markdownFiles(dir) {
  const files = []
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (item.name.startsWith('.') || item.name === 'node_modules') continue
    const path = join(dir, item.name)
    if (item.isDirectory()) files.push(...markdownFiles(path))
    else if (extname(item.name) === '.md') files.push(path)
  }
  return files
}

function prose(path) {
  return readFileSync(path, 'utf8').replace(/^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\1\s*$/gm, '')
}

function anchors(source) {
  const found = new Set()
  for (const [, value] of source.matchAll(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const slug = value.trim().toLowerCase().replace(/<[^>]*>/g, '')
      .replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, '').replace(/\s/g, '-')
    let id = slug
    for (let suffix = 1; found.has(id); suffix++) id = slug + '-' + suffix
    found.add(id)
  }
  for (const [, id] of source.matchAll(/\b(?:id|name)=["']([^"']+)["']/g)) found.add(id)
  return found
}

function* destinations(source) {
  const text = source.replace(/(`+)[^\n]*?\1/g, '')
  for (const link of text.matchAll(/\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\s*\)/g)) {
    yield link[1] ?? link[2]
  }
  for (const ref of text.matchAll(/^\s{0,3}\[[^\]]+\]:\s*(?:<([^>]+)>|(\S+))/gm)) yield ref[1] ?? ref[2]
  for (const tag of text.matchAll(/<(?:a|img|source)\b[^>]*>/gi)) {
    for (const [, attr, , value] of tag[0].matchAll(/\b(href|src|srcset)\s*=\s*(["'])(.*?)\2/gi)) {
      if (attr.toLowerCase() === 'srcset') {
        for (const item of value.split(',')) yield item.trim().split(/\s+/)[0]
      } else yield value
    }
  }
}

test('documentation links, images and Markdown anchors resolve locally', () => {
  const documents = markdownFiles(root)
  const contents = new Map(documents.map(path => [path, prose(path)]))
  const headings = new Map(documents.map(path => [path, anchors(contents.get(path))]))
  const missing = []
  for (const [path, source] of contents) {
    for (const href of destinations(source)) {
      if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) continue
      const [location, fragment] = href.split('#')
      const file = decodeURIComponent(location.split('?')[0])
      const target = file ? resolve(file.startsWith('/') ? root : dirname(path), file.replace(/^\/+/, '')) : path
      if (!existsSync(target) || (fragment && headings.has(target) && !headings.get(target).has(decodeURIComponent(fragment)))) {
        missing.push(relative(root, path) + ' → ' + href)
      }
    }
  }
  assert.deepEqual(missing, [])

  const readmeLinks = new Set(destinations(contents.get(join(root, 'README.md'))))
  for (const directory of ['desk/hardware/models', 'docs/media/pokedesk']) {
    for (const file of readdirSync(join(root, directory))) {
      assert.ok(readmeLinks.has(directory + '/' + file), 'README must link to ' + file)
    }
  }
})
