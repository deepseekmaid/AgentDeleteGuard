# Agent host integration

[Official DeepSeek Harness](../adapters/dsh/README.en.md) is the reference integration. For another Windows agent, wire both checks into the host, including nested tools. The Node module uses built-ins only.

## Host contract

Call `createAgentGuard` once per trusted host configuration. Pass an existing absolute Windows directory as `root`. The default `Tree` policy protects the root, ancestors and whole-child batches. `mode: "Agent"` selects strict single-file rules. Providing `deleteWithin` by itself also selects that strict policy. Keep policy outside model arguments and reload the host after a configuration change.

```js
import { createAgentGuard } from './agent/guard.mjs'

export function protectTools(settings, host) {
  const guard = createAgentGuard(settings)
  return {
    async files(request) {
      // Use the same parser and immutable plan for checks and execution.
      const plan = host.parseFileOperations(request)
      const refusal = guard.checkOperations(plan, host.workingDirectory)
      if (refusal) throw new Error(refusal)
      return host.executeFileOperations(plan)
    },
    async powershell(command) {
      const refusal = guard.checkCommand(command)
      if (refusal) throw new Error(refusal)
      return host.runPowerShell(['-NoLogo', '-NoProfile', '-NonInteractive',
        '-Command', guard.prelude + command])
    },
  }
}
```

The host supplies these three methods and its authoritative absolute working directory. Keep existing approval, isolation and working-directory checks. Pass the argument array directly to a Windows PowerShell executable without shell interpolation. Treat a thrown exception, startup failure or exit code 73 as a failed request. Never retry through an unguarded executor. The prelude must execute inside the same runspace as the command.

| Normalized operation | Tree policy |
| --- | --- |
| `{kind:'delete', path}` | Check every source path, resolving relative paths against the session directory. Permit ordinary multi-file batches. |
| `{kind:'update', path, moveTo}` | Check move sources as removals. Plain edits pass through. |
| `{kind:'write', path, content}` | Allow writes including empty content. |
| `{kind:'add', path}`, `{kind:'read', path}` | Forward to the host's usual controls. |
| Unknown kind or malformed list | Refuse the plan before the first operation. |

Use a trusted parser to map destructive operations correctly. An unrecognized host tool does not automatically call this API. The optional strict policy applies heuristic command screening, which may match quoted examples or dry runs. Keep the PowerShell runtime check in place for computed targets.

## Tests

Run `node --test tests/Agent.test.mjs` on Windows and the PowerShell suite from the root. The policy tests inspect example command strings without running them. The DeepSeek Harness test exercises real host tools in an independent context.

## Limits

An allowed file can be deleted on every separate call. Granting a scope permits gradual loss of all its files. The guard cannot predict future calls. Nonempty replacements, edits that remove all text, unintegrated tools, arbitrary programs and races remain possible. Treat agents as cooperative clients. See [security policy](../SECURITY.md).
