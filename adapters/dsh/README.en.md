# DeepSeek Harness for Windows

**Language / 语言:** [<kbd>简体中文</kbd>](README.md) · [<kbd>English</kbd>](README.en.md)

[Official downloads](https://www.deepseek.com/en/harness/) · [Host source](https://github.com/deepseek-ai/deepseek-harness)

The integration targets the official Windows x64 desktop package 0.3.0-rc.3. Keep the project layout in a trusted location. Review local script policy before use. From the project root create a private configuration and print the adapter URI.

```powershell
$settingsPath = Join-Path $PWD.Path 'adapters\dsh\settings.json'
if (Test-Path -LiteralPath $settingsPath) { throw 'Review existing settings first' }
@{
    root = [Environment]::GetFolderPath('UserProfile')
    mode = 'Tree'
} | ConvertTo-Json | Set-Content -LiteralPath $settingsPath -Encoding UTF8
$adapterPath = (Resolve-Path -LiteralPath .\adapters\dsh\DesktopExecutor.mjs).ProviderPath
[uri]::new($adapterPath).AbsoluteUri
```

Back up the active desktop profile's `cordis.patch.yml`. Verify the base entry ID and replace the placeholder with the URI. If the desktop profile already replaces the PowerShell provider, migrate that URI in place and avoid duplicate registration.

```yaml
- id: pwsh-sandbox
  disabled: true
- insert:
    - id: agent-delete-guard-pwsh
      name: '<adapter-file-uri>'
```

Restart the desktop application. Run `Get-DeleteGuard` through one-shot `pwsh` under standard and PTC dispatch. Verify the enabled flag, mode and root. Exit 73 means bootstrap failed. To revert, remove the inserted entries or restore the previous URI and restart.

`Tree` is the default. It allows ordinary batches, moves, recursive cleanup and empty files. To retain the former restrictive behavior set `mode` to `Agent`. A nonempty `deleteWithin` also selects Agent when mode is omitted. Remove that property to use Tree.

## Integration regression

In a disposable Windows shell at the project root, set `$desktopExe` to the installed official desktop executable and `$engineExe` to the PowerShell executable. Use an environment where reviewed source is permitted. The synthetic suite exercises the bundled tool services through Electron's Node runtime. It creates an independent Cordis context without model credentials.

```powershell
$runtime = Join-Path (Split-Path $desktopExe) 'resources\app.asar\dsh'
$env:ELECTRON_RUN_AS_NODE = '1'
$result = & $desktopExe .\tests\DSH.mjs $runtime $engineExe workspace-write | Out-String
if ($LASTEXITCODE -ne 0 -or $result -notmatch '"mode":"standard"' -or $result -notmatch '"mode":"ptc"') {
    throw 'Incomplete integration test'
}
$result
```

The adapter relies on the host's runtime argument and one-shot executor contract. Re-test after upgrades. Standard and PTC requests are checked at the tool layer. Persistent PTYs, remote execution and arbitrary external commands require separate controls.
