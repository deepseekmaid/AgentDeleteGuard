# AgentDeleteGuard

**Language / 语言:** [<kbd>简体中文</kbd>](README.md) · [<kbd>English</kbd>](README.en.md)

[DeepSeek Harness installation](adapters/dsh/README.en.md) · [Other hosts](docs/agents.md) · [Design and test evidence](docs/design.md)

**0.3.0-alpha1** protects a Windows directory against accidental whole-tree deletion. The primary adapter targets [DeepSeek Harness for Windows](https://www.deepseek.com/en/harness/). The Node policy uses built-ins and the PowerShell module works with Windows PowerShell 5.1 and PowerShell 7 in FullLanguage.

Independent community project. For the tested distribution, open **Releases**, select the `v0.3.0-alpha1` pre-release and download `AgentDeleteGuard-0.3.0-alpha1.zip` with `SHA256SUMS.txt`. Extract the entire folder. See the [Windows results](docs/verification.md) and [changelog](CHANGELOG.md).

## Default behavior

Use `Tree` for ordinary coding. It checks the target and scope of an operation without imposing a file count limit. Native permissions, approvals and sandbox rules still apply.

| Request | Tree policy |
| --- | --- |
| Remove selected files by array, pipeline or wildcard | Allow partial cleanup |
| Remove a project build directory recursively | Allow after path validation |
| Apply a multi-file patch using relative paths, rename files or create an empty file | Allow ordinary changes |
| Delete the protected root or an ancestor | Refuse |
| Select every immediate child of the root in one checked batch, even the last child | Refuse the batch before native deletion |
| Bash, Git and other external commands | No blanket text rejection. These paths can operate outside the guard. |

The default cannot stop separate commands from progressively removing data. Edits, overwrites, external programs, remote tools and concurrent path changes can cause data loss. See [limits](SECURITY.md).

## Install in DeepSeek Harness

Follow the [desktop configuration and rollback guide](adapters/dsh/README.en.md). Use a trusted project directory. The adapter checks standard and nested PTC operations, parses `apply_patch` through the host and registers the PowerShell guard inside one-shot `-NoProfile` children.

**Upgrading from 0.2**. A root-only configuration now selects Tree. Set `mode` to `Agent` to retain the previous restrictive behavior. Providing `deleteWithin` without a mode also selects Agent. The legacy [Wings entry](adapters/wings/README.en.md) is optional.

## Standalone tests

```powershell
node --test tests/Agent.test.mjs
powershell.exe -NoProfile -NonInteractive -File .\tests\Run.ps1
pwsh.exe -NoProfile -NonInteractive -File .\tests\Run.ps1
```

Use fresh sessions where local reviewed scripts are permitted. The suite creates synthetic files and checks their contents. The separate desktop test requires the application runtime.

## Standalone PowerShell

```powershell
Import-Module .\PSDeleteGuard\PSDeleteGuard.psd1 -ErrorAction Stop
Enable-DeleteGuard -Mode Tree -ErrorAction Stop
Get-DeleteGuard
```

`Root` defaults to the Windows user profile. Inspect `Enabled`, `Root` and `Mode`. `DirectChildren` is an opt-in PowerShell policy protecting each immediate child individually. Disable the existing handler before switching modes.

## Optional interactive setup and removal

Keep the `PSDeleteGuard` module directory in a trusted, stable location. To enable on startup, add the following to `$PROFILE.CurrentUserAllHosts` **in each desired engine** after placing the module under the profile directory's `Modules` folder. Review any existing lookup handlers first.

```powershell
$modulePath = Join-Path (Split-Path $PROFILE.CurrentUserAllHosts) 'Modules\PSDeleteGuard\PSDeleteGuard.psd1'
Import-Module $modulePath -ErrorAction Stop
Enable-DeleteGuard -Mode Tree -ErrorAction Stop
```

Reopen the shell and check `Get-DeleteGuard`. To uninstall, remove those profile lines, run `Disable-DeleteGuard` and `Remove-Module PSDeleteGuard`, then remove the module directory you installed. Existing processes have their own registrations.

For automation with `-NoProfile`, run the import, enable and status check **inside the process executing the work**. Stop the job if any step fails. See [automation and architecture](docs/design.md).

## Scope

This is an opt-in guard against mistakes. The caller can disable it. Cached command objects, file APIs, external programs and unregistered runspaces can skip it. Validation and native I/O are separate. Never test with real personal data. Read [SECURITY.md](SECURITY.md) before relying on the module.

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
