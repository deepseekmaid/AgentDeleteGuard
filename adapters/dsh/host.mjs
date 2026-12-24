import { readFileSync } from 'node:fs'
import { createAgentGuard } from '../../agent/guard.mjs'
import { basename, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const runtime = process.argv[2]
if (!runtime || !isAbsolute(runtime)) throw new Error('DeleteGuard: DeepSeek Harness desktop runtime path is missing')
const executorURL = pathToFileURL(join(runtime, 'node_modules', '@deepseek-ai', 'dsh-pwsh-sandbox', 'lib', 'index.js'))
const { default: SandboxPwshExecutor } = await import(executorURL.href)
const localURL = pathToFileURL(join(runtime, 'node_modules', '@deepseek-ai', 'dsh-pwsh-local', 'lib', 'index.js'))
const { ENCODING_PREAMBLE } = await import(localURL.href)
if (typeof SandboxPwshExecutor?.prototype.argv !== 'function' || typeof ENCODING_PREAMBLE !== 'string') {
  throw new Error('DeleteGuard: unsupported DeepSeek Harness PowerShell executor')
}

const patchURL = pathToFileURL(join(runtime, 'node_modules', '@deepseek-ai', 'dsh-fs-patch', 'lib', 'index.js'))
const { parsePatch } = await import(patchURL.href)
if (typeof parsePatch !== 'function') throw new Error('DeleteGuard: missing host patch parser')

export function createDesktopExecutor(settingsURL) {
  const settings = JSON.parse(readFileSync(settingsURL, 'utf8').replace(/^\uFEFF/, ''))
  if (Object.keys(settings).some(key => !['root', 'mode', 'deleteWithin'].includes(key))) {
    throw new Error('DeleteGuard: unsupported settings')
  }
  const guard = createAgentGuard(settings)

  return class GuardedDesktopPwshExecutor extends SandboxPwshExecutor {
    static inject = [...SandboxPwshExecutor.inject, 'tools', 'workingDirectory']

    constructor(ctx, config) {
      super(ctx, config)
      ctx.tools.guard(exec => {
        const args = exec.arguments
        switch (exec.name) {
          case 'pwsh':
            if (guard.mode === 'Agent' && typeof args?.description !== 'string') return 'DeleteGuard: expected one-shot pwsh'
            return guard.checkCommand(args?.command)
          case 'apply_patch': {
            try {
              const cwd = exec.agent ? ctx.workingDirectory.get(exec.agent.session) : process.cwd()
              return guard.checkOperations(parsePatch(args.input), cwd)
            } catch {
              return 'DeleteGuard: unable to verify patch'
            }
          }
          case 'write':
            return guard.checkOperations([{ kind: 'write', path: args?.file_path, content: args?.content }])
          case 'bash':
            if (guard.mode === 'Agent') return 'DeleteGuard: bash has no registered deletion guard'
        }
      })
    }

    argv(spec) {
      const original = super.argv(spec)
      const executable = basename(original[0]).toLowerCase()
      if (!['pwsh.exe', 'powershell.exe', 'pwsh', 'powershell'].includes(executable) ||
          original.length !== 6 || original[1] !== '-NoLogo' || original[2] !== '-NoProfile' ||
          original[3] !== '-NonInteractive' || original[4] !== '-Command' ||
          typeof original[5] !== 'string' || !original[5].startsWith(ENCODING_PREAMBLE)) {
        throw new Error('DeleteGuard: unsupported DeepSeek Harness PowerShell command line')
      }
      return [...original.slice(0, -1), ENCODING_PREAMBLE + guard.prelude + original[5].slice(ENCODING_PREAMBLE.length)]
    }
  }
}
