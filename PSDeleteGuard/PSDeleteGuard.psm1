$script:registration = $null

function Enable-DeleteGuard {
    [CmdletBinding()]
    param(
        [string] $Root = [Environment]::GetFolderPath('UserProfile'),
        [ValidateSet('Tree', 'DirectChildren', 'Agent')]
        [string] $Mode = 'Tree',
        [string] $DeleteWithin = ''
    )

    if ([Environment]::OSVersion.Platform -ne 'Win32NT') {
        throw 'DeleteGuard: Windows is required'
    }
    if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') {
        throw 'DeleteGuard: FullLanguage is required'
    }
    $Root = $Root.Replace('/', '\').TrimEnd('\')
    if ($Root -notmatch '^[a-z]:\\[^:*?"<>|\r\n]+$' -or
        $Root -match '[ .](?:\\|$)' -or
        [IO.Path]::GetFullPath($Root) -ine $Root -or
        -not [IO.Directory]::Exists($Root)) {
        throw 'DeleteGuard: specify an existing absolute local directory below a drive root'
    }
    for ($dir = [IO.DirectoryInfo]::new($Root); $null -ne $dir; $dir = $dir.Parent) {
        if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'DeleteGuard: a protected directory cannot traverse a reparse point'
        }
    }
    if ($DeleteWithin) {
        $DeleteWithin = $DeleteWithin.Replace('/', '\').TrimEnd('\')
        if ($Mode -ne 'Agent' -or $DeleteWithin -notmatch '^[a-z]:\\[^:*?"<>|\r\n]+$' -or
            $DeleteWithin -match '[ .](?:\\|$)|~[0-9]' -or
            [IO.Path]::GetFullPath($DeleteWithin) -ine $DeleteWithin -or
            ![IO.Directory]::Exists($DeleteWithin) -or
            $Root -eq $DeleteWithin -or
            $Root.StartsWith($DeleteWithin + '\', [StringComparison]::OrdinalIgnoreCase)) {
            throw 'DeleteGuard: invalid Agent deletion scope'
        }
        for ($dir = [IO.DirectoryInfo]::new($DeleteWithin); $dir; $dir = $dir.Parent) {
            if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw 'DeleteGuard: linked deletion scope'
            }
        }
    }
    $GuardDirectory = $PSScriptRoot
    $lookup = $ExecutionContext.InvokeCommand
    if ($script:registration) {
        if ($script:registration.Root -eq $Root -and $script:registration.Mode -eq $Mode -and
            $script:registration.DeleteWithin -eq $DeleteWithin -and
            [object]::ReferenceEquals($script:registration.Lookup, $lookup.PostCommandLookupAction)) { return }
        throw 'DeleteGuard: conflicting registration. Check Get-DeleteGuard before changing policy.'
    }
    if ($ExecutionContext.SessionState.PSVariable.Get('global:PSDeleteGuardState')) {
        throw 'DeleteGuard: another module instance owns this runspace'
    }

    $state = @{
        Directory = $GuardDirectory
        Root = $Root
        Mode = $Mode
        DeleteWithin = $DeleteWithin
        ValidatorPath = [IO.Path]::Combine($GuardDirectory, 'Validator.ps1')
        NativePath = [IO.Path]::Combine($GuardDirectory, 'NativePath.ps1')
        Previous = $lookup.PostCommandLookupAction
        Lookup = $null
        Proxy = $null
        Validate = $null
        Native = $null
        PathApi = $null
        Refuse = { begin { throw [UnauthorizedAccessException]::new('DeleteGuard: deletion validator unavailable or conflicting') } }
    }

    $lookup.PostCommandLookupAction = {
        param($sender, $eventArgs)
        $state = $script:registration
        $command = $eventArgs.Command
        if ($command -is [Management.Automation.AliasInfo]) { $command = $command.ResolvedCommand }
        $recognized = $command -is [Management.Automation.CmdletInfo] -and
            $command.Name -eq 'Remove-Item' -and $command.ModuleName -eq 'Microsoft.PowerShell.Management'

        $previous = $state.Previous
        if ($null -ne $previous) {
            try {
                $null = & $previous $sender $eventArgs
            } catch {
                if ($recognized) {
                    $eventArgs.CommandScriptBlock = $state.Refuse
                    return
                }
                throw
            }
            $after = $eventArgs.Command
            if ($after -is [Management.Automation.AliasInfo]) { $after = $after.ResolvedCommand }
            if ($after -is [Management.Automation.CmdletInfo] -and $after.Name -eq 'Remove-Item' -and
                $after.ModuleName -eq 'Microsoft.PowerShell.Management') {
                $recognized = $true
                $command = $after
            } elseif ($recognized) {
                $eventArgs.CommandScriptBlock = $state.Refuse
                return
            }
        }
        if (-not $recognized) { return }

        # Engine callback failures can be swallowed. Bind the refusal before loading anything.
        $eventArgs.CommandScriptBlock = $state.Refuse
        $state.Native = $command
        if ($null -eq $state.Proxy) {
            try { & $state.ValidatorPath -GuardState $state }
            catch { return }
        }
        if ($state.Proxy -is [scriptblock] -and $state.Validate -is [scriptblock]) {
            $eventArgs.CommandScriptBlock = $state.Proxy
        }
    }
    $state.Lookup = $lookup.PostCommandLookupAction
    $global:PSDeleteGuardState = $state
    $script:registration = $state
}

function Get-DeleteGuard {
    [CmdletBinding()]
    param()
    $state = $script:registration
    [pscustomobject]@{
        Enabled = $null -ne $state -and [object]::ReferenceEquals(
            $state.Lookup, $ExecutionContext.InvokeCommand.PostCommandLookupAction) -and
            [object]::ReferenceEquals($state, $global:PSDeleteGuardState)
        Root = $(if ($state) { $state.Root })
        Mode = $(if ($state) { $state.Mode })
        DeleteWithin = $(if ($state) { $state.DeleteWithin })
        ValidatorLoaded = $null -ne $state -and $null -ne $state.Proxy
    }
}

function Disable-DeleteGuard {
    [CmdletBinding()]
    param()
    $state = $script:registration
    if (!$state) { return }
    $lookup = $ExecutionContext.InvokeCommand
    if (![object]::ReferenceEquals($lookup.PostCommandLookupAction, $state.Lookup)) {
        throw 'DeleteGuard: another handler took ownership. Restart this session to reset the chain.'
    }
    $lookup.PostCommandLookupAction = $state.Previous
    $script:registration = $null
    Remove-Variable -Scope Global -Name PSDeleteGuardState -ErrorAction SilentlyContinue
}

$ExecutionContext.SessionState.Module.OnRemove = { Disable-DeleteGuard }
Export-ModuleMember -Function Enable-DeleteGuard, Get-DeleteGuard, Disable-DeleteGuard
