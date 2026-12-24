# Architecture and validation

## Agent integration

The primary adapter checks structured operations in the DeepSeek Harness tool guard after approval. It inspects each actual nested PTC tool request. The desktop executor inserts the Tree bootstrap by default before one-shot commands. See [host contract](agents.md) for the generic mapping. The following PowerShell policies are also available for interactive use.

## Runspace lifecycle

`Import-Module` exports three commands. `Enable-DeleteGuard` captures one local root, chains the existing `PostCommandLookupAction` and retains an identity reference for `Get-DeleteGuard`. The proxy and validator are loaded on first matching lookup. The runtime reserves `$global:PSDeleteGuardState` so that the caller-bound proxy can reach its configuration. Avoid editing this variable. Unloading restores the previous handler if this module still owns the registration.

For a script started with `-NoProfile`, place this block at the start of the script in the project root. Keep all guarded work in that runspace. Use an absolute manifest path for other locations.

```powershell
try {
    Import-Module (Join-Path $PSScriptRoot 'PSDeleteGuard\PSDeleteGuard.psd1') -ErrorAction Stop
    PSDeleteGuard\Enable-DeleteGuard -Mode Tree -ErrorAction Stop
    if (!(PSDeleteGuard\Get-DeleteGuard).Enabled) { throw 'Guard inactive' }
} catch {
    throw
}
# Run the intended work here.
```

## Decision path

1. Resolve the command or alias. For a recognized native `Remove-Item`, bind a refusal script before attempting lazy loading. A prior callback failure or missing validator must result in refusal.
2. Capture bound paths, switches and pipeline inputs for the entire invocation. Preserve explicit and inherited preview preferences. Skip filesystem policy for other providers.
3. Normalize local provider paths. Inspect components and potentially recursive directories for reparse points. Resolve common short-name patterns and check other drive mappings through Win32 APIs on demand.
4. In Agent mode reject unapproved paths, directories, wildcard selections, batches and recursive requests. In Tree and DirectChildren modes reject the protected directory and ancestors. Check immediate-child coverage even with a single selected item. `DirectChildren` additionally rejects any direct child and wildcards anchored at the root.
5. Invoke the native command with buffered arguments after validation. Native errors can still leave a partially completed operation. Cost scales with the batch size and entries scanned. Long pipelines defer execution until input ends.

A single request cannot predict future independent requests. Tree refuses a batch that covers every immediate child, while allowing partial batches and separately requested cleanup. See [security boundaries](../SECURITY.md).

## Evidence and design decisions

Reviewed 2026-12-17. Microsoft Learn references describe published Windows PowerShell 5.1 and PowerShell 7.6 behavior. The lookup API reference targets SDK 7.4. Runtime tests establish compatibility for the specific Windows engines exercised.

| Evidence | Decision | Regression |
| --- | --- | --- |
| [Manifest](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_module_manifests?view=powershell-7.6) and [validation](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/test-modulemanifest) | Explicit exports and edition declarations | Validate the manifest before import |
| [Lookup callback](https://learn.microsoft.com/en-us/dotnet/api/system.management.automation.commandinvocationintrinsics.postcommandlookupaction?view=powershellsdk-7.4.0) and [profile loading](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_profiles?view=powershell-7.6) | Register per runspace, with explicit bootstrapping for automation | Re-enable, unload, prior callback failure |
| [5.1 removal](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.management/remove-item?view=powershell-5.1) and [7.6 removal](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.management/remove-item?view=powershell-7.6) | Use bound parameters and retain native execution | Mixed arrays, pipeline, partial and broad filters |
| [Strict mode](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/set-strictmode?view=powershell-7.6) | Index optional keys, preserve the caller's preview preference | Strict ordinary deletion and local preview |
| [saferm wrapper](https://github.com/softpano/saferm) | Keep policy explicit and separate from app integration | Standalone core suite |
| [GitHub workflow security](https://docs.github.com/en/actions/reference/security/secure-use) and [licensing](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository) | Hosted Windows runners, pinned checkout, read-only token and root license | Review workflow and distribution contents |

## Conflicts and outstanding evidence

- An alias-only wrapper misses module-qualified calls. The lookup callback covers the tested qualified calls but can miss cached command objects.
- A module-scoped proxy on 5.1 lost a local preview preference in testing. The proxy is now created in caller context on both engines.
- A signature-restricted test environment refused the unsigned build. The previous desktop integration returned exit 73 before the user command. Successful local source tests used a test-process-only execution policy override.

## DeepSeek Harness release target

The primary adapter targets the official [Windows desktop download](https://www.deepseek.com/harness/). The 0.3.0-rc.3 release mounts `dsh-tool-registry-native` and `dsh-tool-registry-ptc` via `setRoot` and `mountRoot`. The test mounts session data before projections, then system prompts and tools. The host uses its existing patch parser and the active session working directory. A single patch is checked before the first operation.

[Host contract](agents.md) · [Desktop integration suite](../tests/DSH.mjs) · [Security boundaries](../SECURITY.md)

Hosted CI, live model sessions, persistent terminals and cross-host deletion are outside the local acceptance matrix.
