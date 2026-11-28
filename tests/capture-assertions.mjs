import assert from 'node:assert/strict'

export function assertCaught(before, after) {
  const speciesId = before.encounter.speciesId
  const added = Object.values(after.box).filter(member => !Object.hasOwn(before.box, member.uid))
  assert.deepEqual(added.map(member => member.speciesId), [speciesId])
  assert.equal(added[0].level, before.encounter.level ?? 1)
  assert.equal(added[0].exp, 0)
  assert.equal(after.encounter, null)
  assert.equal(after.dex[speciesId], 'caught')
  const completed = after.research?.tasks.some(task => task.progress === task.target &&
    (before.research?.tasks.find(previous => previous.id === task.id)?.progress ?? 0) < task.target)
  assert.equal(after.lastResult.kind, completed ? 'research' : 'caught')
}
