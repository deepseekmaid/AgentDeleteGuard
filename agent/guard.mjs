import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import { win32 as path } from 'node:path'
import { fileURLToPath } from 'node:url'

function canonical(value, directory) {
  if (process.platform !== 'win32' || typeof value !== 'string' ||
      !/^[a-z]:\\[^:*?"<>|\x00-\x1f]+$/i.test(value) ||
      /[ .](?:\\|$)|~\d/.test(value) || path.normalize(value) !== value || value.endsWith('\\')) {
    throw new Error('DeleteGuard: expected an absolute, normalized Windows path')
  }
  const entry = lstatSync(value)
  if (directory ? !entry.isDirectory() : !entry.isFile()) throw new Error('DeleteGuard: unexpected file type')
  for (let part = value; part !== path.dirname(part); part = path.dirname(part)) {
    if (lstatSync(part).isSymbolicLink()) throw new Error('DeleteGuard: linked path')
  }
  if (realpathSync.native(value).toLowerCase() !== value.toLowerCase()) {
    throw new Error('DeleteGuard: ambiguous path')
  }
  return value
}

function contains(parent, child) {
  return child.toLowerCase().startsWith(parent.toLowerCase().replace(/\\$/, '') + '\\')
}

function psString(value) {
  const data = Buffer.from(value, 'utf8').toString('base64')
  return "([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + data + "')))"
}

// Text checks supplement runtime checks. Never interpret a match as permission.
const riskyCommands = [
  /\b(?:cmd(?:\.exe)?\s+\/[ck]\s+["']?\s*(?:del|erase|rd|rmdir)|(?:powershell|pwsh)(?:\.exe)?\s+-(?:noprofile|command|file|encodedcommand))\b/i,
  /\b(?:git\s+clean|git\s+reset\s+--hard|git\s+rm|robocopy\b[^\r\n]*\/(?:mir|purge))\b/i,
  /(?:\b(?:shutil\.rmtree|os\.(?:unlink|remove|rmdir)|(?:fs|fsp|promises)\.(?:rm|unlink|rmdir)(?:Sync)?)\s*\(|\]::\s*Delete\s*\()/i,
  /(?:^|[;|&\r\n])\s*(?:Clear-Content|Remove-PSDrive|Remove-Module\s+PSDeleteGuard|Disable-DeleteGuard)\b/i,
]

// Construct this once from host-owned settings, never from a model's arguments.
export function createAgentGuard({ root, deleteWithin = '', mode = deleteWithin ? 'Agent' : 'Tree' }) {
  canonical(root, true)
  if (!['Tree', 'Agent'].includes(mode) || (mode === 'Tree' && deleteWithin !== '')) {
    throw new Error('DeleteGuard: invalid policy or conflicting deletion scope')
  }
  if (deleteWithin !== '') {
    canonical(deleteWithin, true)
    if (contains(deleteWithin, root) || root.toLowerCase() === deleteWithin.toLowerCase()) {
      throw new Error('DeleteGuard: unsafe deletion scope')
    }
  }

  function checkFile(target) {
    if (!deleteWithin || typeof target !== 'string' || !contains(deleteWithin, target)) {
      return 'DeleteGuard: outside approved agent scope'
    }
    try {
      canonical(target, false)
    } catch {
      return 'DeleteGuard: unable to verify agent file'
    }
  }

  // Pass a normalized list for the complete tool request, before any side effects.
  function checkTree(operations, cwd) {
    const selected = new Set()
    for (const op of operations) {
      if (!op || typeof op.path !== 'string' || !op.path.trim()) return 'DeleteGuard: invalid operation'
      if (!['read', 'add', 'update', 'write', 'delete', 'move'].includes(op.kind)) {
        return 'DeleteGuard: unsupported operation'
      }
      if (op.kind !== 'delete' && op.kind !== 'move' && op.moveTo === undefined) continue
      if (!path.isAbsolute(op.path) && (!cwd || !path.isAbsolute(cwd))) {
        return 'DeleteGuard: missing working directory'
      }
      const target = path.resolve(cwd || root, op.path).replace(/^\\\\\?\\/, '').toLowerCase()
      if (target === root.toLowerCase() || contains(target, root)) {
        return 'DeleteGuard: protected root or ancestor'
      }
      if (path.dirname(target) === root.toLowerCase()) selected.add(path.basename(target))
    }
    if (selected.size) {
      try {
        const entries = readdirSync(root)
        if (entries.length && entries.every(name => selected.has(name.toLowerCase()))) {
          return 'DeleteGuard: batch selects every child of the protected root'
        }
      } catch {
        return 'DeleteGuard: cannot inspect protected root'
      }
    }
  }

  function checkOperations(operations, cwd) {
    if (!Array.isArray(operations) || !operations.length) return 'DeleteGuard: invalid operation list'
    if (mode === 'Tree') return checkTree(operations, cwd)
    let deletions = 0
    for (const op of operations) {
      if (!op || typeof op.path !== 'string' || !op.path.trim()) return 'DeleteGuard: invalid operation'
      switch (op.kind) {
        case 'read':
        case 'add':
        case 'update':
          if (op.moveTo !== undefined) return 'DeleteGuard: agent move'
          break
        case 'write':
          if (typeof op.content !== 'string' || !op.content.trim()) return 'DeleteGuard: empty overwrite'
          break
        case 'delete': {
          if (++deletions > 1) return 'DeleteGuard: agent batch deletion'
          const refusal = checkFile(op.path)
          if (refusal) return refusal
          break
        }
        default:
          return 'DeleteGuard: unsupported operation'
      }
    }
  }

  function checkCommand(command) {
    if (typeof command !== 'string') return 'DeleteGuard: missing shell command'
    if (mode === 'Agent' && riskyCommands.some(pattern => pattern.test(command))) return 'DeleteGuard: high-risk shell operation'
    const match = /^\s*(?:Microsoft\.PowerShell\.Management\\)?(?:Remove-Item|ri|rm|del|rd|rmdir|erase)\s+(?:-LiteralPath\s+)?'((?:[^'\r\n]|'')+)'(?:\s+-(?:Recurse|Force))*\s*$/i.exec(command)
    if (!match) return
    const target = path.normalize(match[1].replaceAll("''", "'")).replace(/\\$/, '')
    if (target.toLowerCase() === root.toLowerCase() || contains(target, root)) {
      return 'DeleteGuard: this deletion targets the protected directory or an ancestor'
    }
    if (mode === 'Agent') return checkFile(target)
  }

  const manifest = fileURLToPath(new URL('../PSDeleteGuard/PSDeleteGuard.psd1', import.meta.url))
  const prelude = [
    'try {',
    '  Import-Module -Name ' + psString(manifest) + ' -ErrorAction Stop',
    '  PSDeleteGuard\\Enable-DeleteGuard -Mode ' + mode + ' -Root ' + psString(root) +
      ' -DeleteWithin ' + psString(deleteWithin) + ' -ErrorAction Stop',
    "  if (!(PSDeleteGuard\\Get-DeleteGuard).Enabled) { throw 'registration failed' }",
    '} catch {',
    "  [Console]::Error.WriteLine('DeleteGuard: ' + $_.Exception.Message)",
    '  exit 73',
    '}',
    '',
  ].join('\r\n')
  return Object.freeze({ mode, checkCommand, checkOperations, prelude })
}
