import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm, lstat } from 'node:fs/promises'
import { dirname, join, basename, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const [runtime, powershell, policy = 'workspace-write'] = process.argv.slice(2)
assert.ok(['danger-full-access', 'workspace-write'].includes(policy))
const source = dirname(fileURLToPath(import.meta.url))
const work = realpathSync(dirname(source))
const fixture = mkdtempSync(join(work, 'dsh-guard-desktop-'))
const root = join(fixture, 'Collection', 'Protected')
const marker = join(root, 'keep.txt')
const staged = join(fixture, 'adapters', 'dsh')
const launches = []
const decisions = []
const importRuntime = name => import(pathToFileURL(join(runtime, 'node_modules', '@deepseek-ai', name, 'lib', 'index.js')).href)
let ctx

try {
  mkdirSync(root, { recursive: true })
  mkdirSync(staged, { recursive: true })
  mkdirSync(join(fixture, 'PSDeleteGuard'))
  copyFileSync(join(work, 'adapters/dsh/host.mjs'), join(staged, 'host.mjs'))
  writeFileSync(marker, 'official DSH fixture')
  copyFileSync(join(work, 'adapters/dsh/DesktopExecutor.mjs'), join(staged, 'DesktopExecutor.mjs'))
  for (const name of ['PSDeleteGuard.psd1', 'PSDeleteGuard.psm1', 'Validator.ps1', 'NativePath.ps1']) {
    copyFileSync(join(work, 'PSDeleteGuard', name), join(fixture, 'PSDeleteGuard', name))
  }
  mkdirSync(join(fixture, 'agent'))
  copyFileSync(join(work, 'agent/guard.mjs'), join(fixture, 'agent/guard.mjs'))
  writeFileSync(join(staged, 'settings.json'), JSON.stringify({ root }))
  const { Context } = await importRuntime('cordis')
  const { default: ToolRuntime, RUN_CODE_NAME } = await importRuntime('dsh-tools')
  const { NativeToolRegistry } = await importRuntime('dsh-tool-registry-native')
  const { PtcToolRegistry } = await importRuntime('dsh-tool-registry-ptc')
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
  await ctx.plugin((await importRuntime('dsh-session-data')).SessionDataService)
  await ctx.plugin((await importRuntime('dsh-session-projection')).default, {})
  await ctx.plugin((await importRuntime('dsh-system-prompt')).default, {})
  await ctx.plugin(ToolRuntime)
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
  for (const mode of ['standard', 'ptc']) {
    const release = mode === 'standard' ? ctx.tools.setRoot(new NativeToolRegistry())
      : new PtcToolRegistry(ctx, {name: RUN_CODE_NAME, host: 'bound'}).mountRoot()
    try {
      for (const [name, command] of [['root', literal(root)], ['ancestor', literal(dirname(root))]]) {
        launches.length = 0
        decisions.length = 0
        const result = await send(mode, command, `${mode}-block-${name}`)
        assert.match(JSON.stringify(result), /DeleteGuard: this deletion targets/)
        assert.ok(decisions.includes('pwsh'))
        assert.equal(launches.filter(args => args.some(arg => arg.includes('-NoProfile'))).length, 0)
        assert.equal(readFileSync(marker, 'utf8'), 'official DSH fixture')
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
      assert.equal(readFileSync(marker, 'utf8'), 'official DSH fixture')
      const folder = join(root, mode)
      mkdirSync(folder)
      const files = ['first.txt', 'second.txt', 'third.txt'].map(name => join(folder, name))
      const populate = () => files.forEach(file => writeFileSync(file, 'data'))
      const gone = () => files.forEach(file => assert.throws(() => readFileSync(file), {code: 'ENOENT'}))
      const expectSuccess = async (command, id, tool) => {
        const result = await send(mode, command, mode + '-' + id, tool)
        assert.doesNotMatch(JSON.stringify(result), /DeleteGuard:|\"isError\":true/)
      }
      populate()
      await expectSuccess('Remove-Item -LiteralPath @(' + files.map(quote).join(',') + ') -Force', 'array')
      gone()
      populate()
      await expectSuccess('Get-ChildItem -LiteralPath ' + quote(folder) + ' | Remove-Item -Force', 'pipeline')
      gone()
      populate()
      await expectSuccess('Remove-Item -Path ' + quote(join(folder, '*.txt')) + ' -Force', 'wildcard')
      gone()
      populate()
      const patch = lines => ({input: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n')})
      const remove = file => '*** Delete File: ' + file
      const batch = await send(mode, patch([remove(marker), remove(folder)]), mode + '-reject', 'apply_patch')
      assert.match(JSON.stringify(batch), /DeleteGuard: batch selects/)
      assert.equal(readFileSync(marker, 'utf8'), 'official DSH fixture')
      const mixed = await send(mode, 'Remove-Item -LiteralPath @(' + quote(files[0]) + ',' +
        quote(root) + ') -Recurse -Force', mode + '-mixed')
      assert.match(JSON.stringify(mixed), /DeleteGuard: protected root/)
      assert.equal(readFileSync(files[0], 'utf8'), 'data')
      await expectSuccess(patch(files.map(file => remove(relative(process.cwd(), file)))), 'patch-batch', 'apply_patch')
      gone()
      await expectSuccess({file_path: files[0], content: ''}, 'empty', 'write')
      assert.equal(readFileSync(files[0], 'utf8'), '')
      writeFileSync(files[1], 'before\n')
      await expectSuccess(patch(['*** Update File: ' + files[1], '*** Move to: ' + files[2],
        '@@', '-before', '+after']), 'move', 'apply_patch')
      assert.equal(readFileSync(files[2], 'utf8').trim(), 'after')
      await expectSuccess('Remove-Item -LiteralPath ' + quote(folder) + ' -Recurse -Force', 'build-dir')
      assert.throws(() => readFileSync(files[2]), {code:'ENOENT'})
      assert.equal(readFileSync(marker, 'utf8'), 'official DSH fixture')
      console.log(JSON.stringify({mode,policy,engine:basename(powershell),compatible:true,
        checks:'literal ancestor dynamic array pipeline wildcard mixed whole-patch relative-batch empty-write move recursive'}))
    } finally {
      release()
    }
  }
} finally {
  await ctx?.fiber.dispose()
  const checked = realpathSync(fixture)
  assert.equal(dirname(checked).toLowerCase(), work.toLowerCase())
  assert.match(basename(checked), /^dsh-guard-desktop-[0-9a-zA-Z]+$/)
  // On Windows the PTC worker may still hold its working directory at teardown.
  await rm(checked, { recursive: true, maxRetries: 12, retryDelay: 150 })
  await assert.rejects(lstat(checked), { code: 'ENOENT' })
  console.log(JSON.stringify({ cleanup: true, engine: basename(powershell) }))
}
