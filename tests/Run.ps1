# Run in a fresh -NoProfile process. All deletion targets are synthetic.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$manifest = Join-Path (Split-Path $PSScriptRoot -Parent) 'PSDeleteGuard\PSDeleteGuard.psd1'
$null = Test-ModuleManifest -Path $manifest
if ($ExecutionContext.InvokeCommand.PostCommandLookupAction) { throw 'Use a clean -NoProfile process' }
Import-Module $manifest -ErrorAction Stop

function Assert-Check([bool] $Condition, [string] $Label) {
    if (!$Condition) { throw "Failed: $Label" }
    Write-Output "ok $Label"
}

function Assert-Blocked([scriptblock] $Action, [string] $Reason) {
    try { & $Action }
    catch {
        if (!$_.Exception.Message.StartsWith("DeleteGuard: $Reason")) { throw }
        Write-Output "blocked $Reason"
        return
    }
    throw "Expected DeleteGuard: $Reason"
}

$base = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
for ($cursor = [IO.DirectoryInfo]::new($base); $cursor; $cursor = $cursor.Parent) {
    if ($cursor.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Use a local temp path without links' }
}
$fixture = Join-Path $base ('psdg-' + [guid]::NewGuid().ToString('N'))
if (Test-Path -LiteralPath $fixture) { throw 'Fixture exists' }
$parent = Join-Path $fixture 'collection'
$tree = Join-Path $parent ('protected ' + [char]0x6811)
$nested = Join-Path $tree 'folder\nested'
$marker = Join-Path $nested 'keep.txt'
$log = Join-Path $tree 'discard.log'
$other = Join-Path $parent 'ordinary.txt'
$wild = Join-Path $tree '*'
$link = Join-Path $fixture 'junction'
$lookup = $ExecutionContext.InvokeCommand
$original = $lookup.PostCommandLookupAction

try {
    $null = [IO.Directory]::CreateDirectory($nested)
    foreach ($file in $marker,$log,$other) { [IO.File]::WriteAllText($file,'marker') }
    Assert-Check (!(Get-DeleteGuard).Enabled) 'import is inert'
    Assert-Blocked { Enable-DeleteGuard -Root 'relative' } 'specify an existing'
    Enable-DeleteGuard -Root $tree
    Enable-DeleteGuard -Root $tree
    Assert-Check ((Get-DeleteGuard).Enabled -and !(Get-DeleteGuard).ValidatorLoaded) 'idempotent and lazy'
    Assert-Blocked { Enable-DeleteGuard -Root $parent } 'conflicting'
    Assert-Blocked { Microsoft.PowerShell.Management\Remove-Item -LiteralPath $tree -Recurse -Force -ErrorAction SilentlyContinue } 'protected root'
    Assert-Blocked { ri -LiteralPath $parent -Recurse -Force } 'protected root'
    Assert-Blocked { Remove-Item -LiteralPath @($other,$tree) -Recurse -Force } 'protected root'
    Assert-Blocked { $other,$tree | Remove-Item -Recurse -Force } 'protected root'
    Assert-Check ([IO.File]::Exists($other)) 'no partial batch'
    Assert-Blocked { Remove-Item -Path $wild -Recurse -Force } 'selection spans'
    Assert-Blocked { Get-ChildItem -LiteralPath $tree -Force | Remove-Item -Recurse -Force } 'batch selects'
    Remove-Item -LiteralPath $tree -Recurse -WhatIf
    Assert-Check ([IO.File]::Exists($marker)) 'preview'
    & {
        $WhatIfPreference = $true
        Remove-Item -LiteralPath $other -Force
    }
    Assert-Check ([IO.File]::Exists($other)) 'inherited preview'
    Push-Location -LiteralPath $parent
    try {
        Assert-Blocked { Remove-Item -LiteralPath ([IO.Path]::GetFileName($tree)) -Recurse -Force } 'protected root'
    } finally { Pop-Location }
    Remove-Item -LiteralPath $other -Force
    Assert-Check (![IO.File]::Exists($other)) 'ordinary deletion with strict mode'
    Remove-Item -Path $wild -Filter '*.log' -Force
    Assert-Check (![IO.File]::Exists($log)) 'partial filter'
    Assert-Blocked { Get-ChildItem -LiteralPath $tree -Force | Remove-Item -Recurse -Force } 'batch selects'
    Assert-Blocked { Remove-Item -Path $wild -Filter '*' -Recurse -Force } 'batch selects'
    $null = New-Item -ItemType Junction -Path $link -Target $tree
    Assert-Blocked { Remove-Item -LiteralPath (Join-Path $link 'folder') -Recurse -Force } 'reparse point'
    [IO.Directory]::Delete($link)
    Disable-DeleteGuard
    Assert-Check (!$lookup.PostCommandLookupAction) 'detached'
    Enable-DeleteGuard -Root $tree -Mode Agent
    Assert-Blocked { Remove-Item -LiteralPath $marker } 'outside approved'
    Disable-DeleteGuard
    Assert-Blocked { Enable-DeleteGuard -Root $tree -Mode Agent -DeleteWithin $parent } 'invalid Agent'
    [IO.File]::WriteAllText($log,'marker')
    Enable-DeleteGuard -Root $tree -Mode Agent -DeleteWithin $nested
    Assert-Check ((Get-DeleteGuard).DeleteWithin -eq $nested) 'agent scope'
    Assert-Blocked { Remove-Item -LiteralPath $log } 'outside approved'
    Assert-Blocked { Remove-Item -LiteralPath $nested -Recurse } 'outside approved'
    Assert-Blocked { Remove-Item -Path (Join-Path $nested '*') } 'agent requires one'
    Assert-Blocked { Remove-Item -LiteralPath $marker -Recurse } 'agent recursion'
    Assert-Blocked { $marker,$log | Remove-Item } 'agent batch'
    Assert-Blocked { Remove-Item -LiteralPath @($marker,$log) } 'agent requires one'
    Assert-Check ([IO.File]::ReadAllText($marker) -eq 'marker') 'agent no partial deletion'
    Remove-Item -LiteralPath $marker
    Assert-Check (![IO.File]::Exists($marker)) 'agent scoped single file'
    [IO.File]::WriteAllText($marker,'marker')
    Disable-DeleteGuard
    Enable-DeleteGuard -Root $tree
    $global:PSDeleteGuardState.ValidatorPath = Join-Path $fixture 'missing.ps1'
    Assert-Blocked { Remove-Item -LiteralPath $tree -Recurse -Force } 'deletion validator unavailable'
    Disable-DeleteGuard
    [IO.File]::WriteAllText($log,'marker')
    Enable-DeleteGuard -Root $tree -Mode DirectChildren
    foreach ($child in Get-ChildItem -LiteralPath $tree -Force) {
        Assert-Blocked { Remove-Item -LiteralPath $child.FullName -Recurse -Force } 'direct child'
    }
    Assert-Blocked { Remove-Item -Path $wild -Filter '*.log' } 'wildcard anchored'
    Assert-Check ([IO.File]::ReadAllText($log) -eq 'marker' -and [IO.File]::ReadAllText($marker) -eq 'marker') 'all direct children preserved'
    Disable-DeleteGuard
    $lookup.PostCommandLookupAction = {
        param($sender, $eventArgs)
        if ($eventArgs.Command -and $eventArgs.Command.Name -eq 'Remove-Item') { throw 'previous callback failed' }
    }
    $previous = $lookup.PostCommandLookupAction
    Enable-DeleteGuard -Root $tree
    Assert-Blocked { Remove-Item -LiteralPath $tree -Recurse -Force } 'deletion validator unavailable'
    Remove-Module PSDeleteGuard
    Assert-Check ([object]::ReferenceEquals($previous,$lookup.PostCommandLookupAction)) 'unload restores prior handler'
    Assert-Check ([IO.File]::ReadAllText($marker) -eq 'marker') 'nested bytes preserved'
    Write-Output "PASS PowerShell $($PSVersionTable.PSVersion)"
} finally {
    $lookup.PostCommandLookupAction = $original
    if ([IO.Path]::GetDirectoryName($fixture) -ne $base -or
        [IO.Path]::GetFileName($fixture) -notmatch '^psdg-[0-9a-f]{32}$') { throw 'Unexpected fixture path' }
    if ([IO.Directory]::Exists($link) -and ([IO.File]::GetAttributes($link) -band [IO.FileAttributes]::ReparsePoint)) {
        [IO.Directory]::Delete($link)
    }
    # Only unlink known files. Unknown entries prevent directory cleanup.
    foreach ($file in $marker,$log,$other) { [IO.File]::Delete($file) }
    foreach ($dir in $nested,([IO.Path]::GetDirectoryName($nested)),$tree,$parent,$fixture) {
        if ([IO.Directory]::Exists($dir)) { [IO.Directory]::Delete($dir) }
    }
}
