import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, basename } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const [runtime, powershell, policy = 'workspace-write'] = process.argv.slice(2)
assert.ok(['danger-full-access', 'workspace-write'].includes(policy))
const source = dirname(fileURLToPath(import.meta.url))
const work = realpathSync(dirname(source))
const fixture = mkdtempSync(join(work, 'wings-guard-desktop-'))
const root = join(fixture, 'Collection', 'Protected')
const marker = join(root, 'keep.txt')
const staged = join(fixture, 'adapters', 'wings')
const launches = []
const decisions = []
const importRuntime = name => import(pathToFileURL(join(runtime, 'node_modules', '@deepseek-ai', name, 'lib', 'index.js')).href)
let ctx

try {
  mkdirSync(root, { recursive: true })
  mkdirSync(staged, { recursive: true })
  mkdirSync(join(fixture, 'PSDeleteGuard'))
  mkdirSync(join(fixture, 'adapters/dsh'))
  copyFileSync(join(work, 'adapters/dsh/host.mjs'), join(fixture, 'adapters/dsh/host.mjs'))
  writeFileSync(marker, 'wings desktop guard fixture')
  copyFileSync(join(work, 'adapters/wings/DesktopExecutor.mjs'), join(staged, 'DesktopExecutor.mjs'))
  for (const name of ['PSDeleteGuard.psd1', 'PSDeleteGuard.psm1', 'Validator.ps1', 'NativePath.ps1']) {
    copyFileSync(join(work, 'PSDeleteGuard', name), join(fixture, 'PSDeleteGuard', name))
  }
  mkdirSync(join(fixture, 'agent'))
  copyFileSync(join(work, 'agent/guard.mjs'), join(fixture, 'agent/guard.mjs'))
  const deleteWithin = join(fixture, 'approved')
  mkdirSync(deleteWithin)
  const locked = process.argv[5] === 'locked'
  writeFileSync(join(staged, 'settings.json'), JSON.stringify(locked ? { root, mode: 'Agent' } : { root, deleteWithin }))
  const { Context } = await importRuntime('cordis')
  const { default: ToolRuntime, RUN_CODE_NAME } = await importRuntime('dsh-tools')
  const { NativeToolExecutor } = await importRuntime('dsh-tool-executor-native')
  const { PtcExecutor } = await importRuntime('dsh-tool-executor-ptc')
  const { default: LocalSubprocess } = await importRuntime('dsh-subprocess-local')
  const { default: GuardedDesktopPwshExecutor } = await import(pathToFileURL(join(staged, 'DesktopExecutor.mjs')).href)

  class CountingSubprocess extends LocalSubprocess {
    spawn(spec) {
      launches.push(spec.argv)
      return super.spawn(spec)
    }
  }

  ctx = new Context()
  ctx.provide('workingDirectory', {
    defaultDirectory: fixture,
    get: () => fixture,
    ensure: async () => fixture,
  })
  await ctx.plugin((await importRuntime('dsh-system-prompt')).default, {})
  await ctx.plugin(ToolRuntime)
  await ctx.plugin((await importRuntime('dsh-session-projection')).default, {})
  await ctx.plugin((await importRuntime('dsh-fs-local')).default, {})
  await ctx.plugin(CountingSubprocess, {})
  await ctx.plugin((await importRuntime('dsh-sandbox-local')).default, {})
  await ctx.plugin((await importRuntime('dsh-sandbox-policy')).default, { mode: policy, workspaceRoot: fixture })
  await ctx.plugin(await importRuntime('dsh-shell-env'), {})
  await ctx.plugin(GuardedDesktopPwshExecutor, { cwd: fixture, pwshPath: powershell, timeoutMs: 20_000 })
  await ctx.plugin(await importRuntime('dsh-tool-fs'), { applyPatch: true })
  await ctx.plugin(await importRuntime('dsh-tool-pwsh'), { enableRunInBackground: false, promoteOnTimeout: false })
  await ctx.plugin((await importRuntime('dsh-ptc-runtime-node')).default, { timeoutMs: 45_000 })
  ctx.on('tools/pre-execute', async call => {
    decisions.push(call.name)
    return { kind: 'allow' }
  })

  async function send(mode, command, id, tool = 'pwsh') {
    const args = tool === 'pwsh' ? { command, description: id, workdir: fixture } : command
    const result = await ctx.tools.execute({
      calls: [{
        type: 'tool-call',
        id,
        name: mode === 'standard' ? tool : RUN_CODE_NAME,
        arguments: JSON.stringify(mode === 'standard' ? args : {
          description: id,
          code: `try { console.log(JSON.stringify(await tools[${JSON.stringify(tool)}](${JSON.stringify(args)}))) }
            catch (error) { console.log(String(error.message)) }`,
        }),
      }],
      signal: AbortSignal.timeout(50_000),
    })
    return result.results[0].result
  }
  const quote = text => `'${text.replaceAll("'", "''")}'`
  const literal = target => `Microsoft.PowerShell.Management\\Remove-Item -LiteralPath ${quote(target)} -Recurse -Force`
  for (const [mode, Executor] of [['standard', NativeToolExecutor], ['ptc', PtcExecutor]]) {
    const release = ctx.tools.setExecutor(new Executor(ctx))
    try {
      for (const [name, command] of [['root', literal(root)], ['ancestor', literal(dirname(root))]]) {
        launches.length = 0
        decisions.length = 0
        const result = await send(mode, command, `${mode}-block-${name}`)
        assert.match(JSON.stringify(result), /DeleteGuard: this deletion targets/)
        assert.ok(decisions.includes('pwsh'))
        assert.equal(launches.filter(args => args.some(arg => arg.includes('-NoProfile'))).length, 0)
        assert.equal(readFileSync(marker, 'utf8'), 'wings desktop guard fixture')
      }
      launches.length = 0
      const read = await send(mode,
        `if (!(Get-DeleteGuard).Enabled) { exit 81 }; Write-Output 'DELETE_GUARD_READY'`,
        `${mode}-startup-ready`)
      assert.match(JSON.stringify(read), /DELETE_GUARD_READY/)
      assert.ok(launches.some(args => args.some(arg => arg.includes('-NoProfile'))))
      const denied = await send(mode,
        `$target = ${quote(root)}\r\nRemove-Item -LiteralPath $target -Recurse -Force -ErrorAction SilentlyContinue`,
        `${mode}-dynamic-denial`)
      assert.match(JSON.stringify(denied), /DeleteGuard: protected root or ancestor/)
      assert.equal(readFileSync(marker, 'utf8'), 'wings desktop guard fixture')
      const mixed = join(fixture, mode + '-patch-control.txt')
      const patch = (...lines) => ({ input: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') })
      const reject = async (tool, args, reason) => {
        const result = await send(mode, args, mode + '-' + tool + '-deny', tool)
        assert.match(JSON.stringify(result), reason)
        assert.equal(readFileSync(marker, 'utf8'), 'wings desktop guard fixture')
      }
      await reject('apply_patch', patch('*** Add File: ' + mixed, '+new', '*** Delete File: ' + marker), /DeleteGuard: outside/)
      assert.throws(() => readFileSync(mixed), { code: 'ENOENT' })
      await reject('apply_patch', patch('*** Update File: ' + marker, '*** Move to: ' + mixed, '@@',
        '-wings desktop guard fixture', '+changed'), /DeleteGuard: agent move/)
      await reject('write', { file_path: marker, content: '' }, /DeleteGuard: empty overwrite/)
      await reject('apply_patch', patch('*** Delete File: relative.txt'), /DeleteGuard: outside/)
      await reject('pwsh', 'Get-ChildItem -LiteralPath ' + quote(root) +
        ' | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }', /DeleteGuard: outside/)
      const add = await send(mode, patch('*** Add File: ' + mixed, '+safe'), mode + '-patch-add', 'apply_patch')
      assert.doesNotMatch(JSON.stringify(add), /DeleteGuard:/)
      assert.equal(readFileSync(mixed, 'utf8').trim(), 'safe')
      const batch = join(deleteWithin, mode + '-batch.txt')
      writeFileSync(batch, 'batch')
      await reject('pwsh', 'Remove-Item -LiteralPath ' + quote(deleteWithin) + ' -Recurse -Force',
        /DeleteGuard:/)
      assert.equal(readFileSync(batch, 'utf8'), 'batch')
      await reject('pwsh', '$target = ' + quote(marker) + '; Remove-Item -LiteralPath $target', /DeleteGuard: outside/)
      const approved = join(deleteWithin, mode + '-patch.txt')
      writeFileSync(approved, 'ok')
      if (locked) {
        await reject('apply_patch', patch('*** Delete File: ' + approved), /DeleteGuard: outside/)
        await reject('pwsh', '$target = ' + quote(approved) + '; Remove-Item -LiteralPath $target', /DeleteGuard: outside/)
        assert.equal(readFileSync(approved, 'utf8'), 'ok')
        console.log(JSON.stringify({ mode, policy, engine: basename(powershell), locked, compatible: true }))
        continue
      }
      await reject('apply_patch', patch('*** Delete File: ' + approved, '*** Delete File: ' + batch),
        /DeleteGuard: agent batch/)
      assert.equal(readFileSync(batch, 'utf8'), 'batch')
      assert.equal(readFileSync(approved, 'utf8'), 'ok')
      const removed = await send(mode, patch('*** Delete File: ' + approved), mode + '-patch-allow', 'apply_patch')
      assert.doesNotMatch(JSON.stringify(removed), /DeleteGuard:/)
      assert.throws(() => readFileSync(approved), { code: 'ENOENT' })
      const regular = join(deleteWithin, `${mode}-ordinary.txt`)
      writeFileSync(regular, 'regular file')
      const allowed = await send(mode, `Remove-Item -LiteralPath ${quote(regular)} -ErrorAction Stop`, `${mode}-ordinary-delete`)
      assert.doesNotMatch(JSON.stringify(allowed), /DeleteGuard:/)
      assert.throws(() => readFileSync(regular), { code: 'ENOENT' })
      console.log(JSON.stringify({ mode, policy, engine: basename(powershell), locked, compatible: true }))
    } finally {
      release()
    }
  }
} finally {
  await ctx?.fiber.dispose()
  const checked = realpathSync(fixture)
  assert.equal(dirname(checked).toLowerCase(), work.toLowerCase())
  assert.match(basename(checked), /^wings-guard-desktop-[0-9a-zA-Z]+$/)
  rmSync(checked, { recursive: true })
}
