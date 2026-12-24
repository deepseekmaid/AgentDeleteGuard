import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdirSync, mkdtempSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createAgentGuard } from '../agent/guard.mjs'

test('host scope and whole-request decisions', t => {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'agent-guard-'))
  const approved = join(root, "build 'output' 树")
  const sibling = approved + '-other'
  const item = join(approved, 'item.txt')
  const other = join(sibling, 'item.txt')
  t.after(() => {
    for (const file of [item, other]) unlinkSync(file)
    for (const dir of [approved, sibling, root]) rmdirSync(dir)
  })
  mkdirSync(approved)
  mkdirSync(sibling)
  for (const file of [item, other]) writeFileSync(file, 'fixture')
  const deny = createAgentGuard({ root, mode: 'Agent' })
  const normal = createAgentGuard({ root })
  const remove = path => ({ kind: 'delete', path })
  assert.equal(normal.mode, 'Tree')
  assert.equal(normal.checkOperations([remove(item), remove(other)]), undefined)
  assert.equal(normal.checkOperations([remove('first'), remove('second')], approved), undefined)
  assert.equal(normal.checkOperations([{ kind: 'update', path: item, moveTo: other }]), undefined)
  assert.equal(normal.checkOperations([{ kind: 'write', path: item, content: '' }]), undefined)
  assert.match(normal.checkOperations([remove(item), remove(root)]), /protected root/)
  assert.match(normal.checkOperations([remove(approved), remove(sibling)]), /every child/)
  assert.match(normal.checkOperations([remove('..')], approved), /protected root/)
  for (const text of ['git clean -n', 'git rm --cached sample', 'pwsh -NoProfile', 'Clear-Content demo']) {
    assert.equal(normal.checkCommand(text), undefined)
  }
  assert.match(deny.checkOperations([remove(item)]), /outside/)
  assert.throws(() => createAgentGuard({ root, deleteWithin: root }))
  assert.throws(() => createAgentGuard({ root, deleteWithin: 'relative' }))
  const guard = createAgentGuard({ root, deleteWithin: approved })
  assert.equal(guard.checkOperations([remove(item)]), undefined)
  const traversal = [approved, '..', 'item.txt'].join(sep)
  for (const path of [approved, sibling, other, 'item.txt', traversal]) {
    assert.match(guard.checkOperations([remove(path)]), /^DeleteGuard:/)
  }
  assert.match(guard.checkOperations([remove(item), remove(item)]), /batch/)
  assert.match(guard.checkOperations([{ kind: 'update', path: item, moveTo: other }]), /move/)
  assert.match(guard.checkOperations([{ kind: 'write', path: item, content: ' ' }]), /empty/)
  assert.match(guard.checkOperations([{ kind: 'unknown', path: item }]), /unsupported/)
  assert.equal(guard.checkOperations([{ kind: 'write', path: item, content: 'safe' }]), undefined)
  assert.equal(guard.checkCommand('Get-ChildItem'), undefined)
  assert.match(guard.prelude, /-Mode Agent/)
  assert.equal(guard.prelude.includes(approved), false)
  // These strings are inspected only. No subprocess is started.
  for (const text of ['cmd /c rd', 'git clean -fd', 'Clear-Content demo', '[IO.File]::Delete($file)',
    'shutil.rmtree(path)', 'fs.rmSync(path)', 'pwsh -NoProfile']) {
    assert.match(guard.checkCommand(text), /high-risk/)
  }
})
