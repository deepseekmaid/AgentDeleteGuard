# Loaded on the first Remove-Item lookup.
param([Parameter(Mandatory)] [hashtable] $GuardState)

$GuardState.Validate = {
    param($Guard, $Batch, $SessionPath)

    $ErrorActionPreference = 'Stop'
    $comparer = [StringComparison]::OrdinalIgnoreCase
    $root = $Guard.Root
    $rootChildren = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $scanDirectories = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)

    function Deny-Delete([string] $Reason, [string] $Target) {
        throw [UnauthorizedAccessException]::new("DeleteGuard: $Reason [$Target]")
    }

    function Test-StrictDescendant([string] $Path, [string] $Directory) {
        $Path.StartsWith($Directory.TrimEnd('\') + '\', $comparer)
    }

    function Get-PathApi([string] $Target) {
        if ($null -eq $Guard.PathApi) {
            try { & $Guard.NativePath -GuardState $Guard }
            catch { Deny-Delete 'native path helper could not load' $Target }
            if ($null -eq $Guard.PathApi) { Deny-Delete 'native path helper did not initialize' $Target }
        }
        $Guard.PathApi
    }

    function Get-DriveDevice([string] $Drive, [string] $Target) {
        $api = Get-PathApi $Target
        $buffer = [Text.StringBuilder]::new(1024)
        $size = $api::QueryDosDeviceW($Drive, $buffer, [uint32]$buffer.Capacity)
        if ($size -eq 0) { Deny-Delete 'drive mapping could not be verified' $Target }
        $device = $buffer.ToString().Split([char]0)[0]
        $volumePrefix = '\Device\HarddiskVolume'
        if (!$device.StartsWith($volumePrefix, $comparer) -or
            $device.Substring($volumePrefix.Length) -notmatch '^[0-9]+$') {
            Deny-Delete 'redirected or non-local drive mapping' $Target
        }
        $device
    }

    function Get-LocalPath([string] $Path) {
        if ($Path.StartsWith('\\?\', $comparer)) { $Path = $Path.Substring(4) }
        if ($Path -notmatch '^[a-zA-Z]:\\[^:*?"<>|]*$') {
            Deny-Delete 'file-system path could not be verified as a local DOS path' $Path
        }
        $fullPath = [IO.Path]::GetFullPath($Path)
        if ($fullPath.Length -gt 3) { $fullPath = $fullPath.TrimEnd('\') }
        if ($fullPath -match '[ .](?:\\|$)') { Deny-Delete 'ambiguous terminal dot or space' $fullPath }

        $drive = $fullPath.Substring(0,2)
        $rootDrive = $root.Substring(0,2)
        if ($drive -ine $rootDrive) {
            if ((Get-DriveDevice $drive $fullPath) -eq (Get-DriveDevice $rootDrive $root)) {
                $fullPath = $rootDrive + $fullPath.Substring(2)
            }
        }
        if ($fullPath -notmatch '~[0-9]+(?:[.\\]|$)') { return $fullPath }

        $api = Get-PathApi $fullPath
        $buffer = [Text.StringBuilder]::new(512)
        $length = $api::GetLongPathNameW($fullPath, $buffer, [uint32]$buffer.Capacity)
        if ($length -gt $buffer.Capacity) {
            $buffer = [Text.StringBuilder]::new([int]$length)
            $length = $api::GetLongPathNameW($fullPath, $buffer, [uint32]$buffer.Capacity)
        }
        if ($length -eq 0 -or $length -ge $buffer.Capacity) {
            Deny-Delete 'possible short-name alias could not be verified' $fullPath
        }
        $resolved = $buffer.ToString()
        if ($resolved.Length -gt 3) { $resolved = $resolved.TrimEnd('\') }
        $resolved
    }

    function Assert-PathComponents([string] $Path) {
        $attributes = $null
        $cursor = $Path
        while ($cursor) {
            try {
                $entry = [IO.File]::GetAttributes($cursor)
                if (($entry -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                    Deny-Delete 'reparse point in the target path' $cursor
                }
                if ($cursor -eq $Path) { $attributes = $entry }
            } catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] {
                # Native Remove-Item retains its own missing-item behavior.
                # Continue towards the drive root to check existing parents.
            }
            $cursor = [IO.Path]::GetDirectoryName($cursor)
        }
        $attributes
    }

    function Add-CheckedTarget([string] $Path) {
        $target = Get-LocalPath $Path
        if ([string]::Equals($root, $target, $comparer) -or (Test-StrictDescendant $root $target)) {
            Deny-Delete 'protected root or ancestor' $target
        }

        if ($Guard.Mode -eq 'Agent' -and (!$Guard.DeleteWithin -or
            !(Test-StrictDescendant $target $Guard.DeleteWithin))) {
            Deny-Delete 'outside approved agent scope' $target
        }
        $attributes = Assert-PathComponents $target
        if ($Guard.Mode -eq 'Agent' -and ($null -eq $attributes -or
            ($attributes -band [IO.FileAttributes]::Directory) -ne 0)) {
            Deny-Delete 'agent requires an existing file' $target
        }
        if ($null -eq $attributes) { return }
        if ([string]::Equals([IO.Path]::GetDirectoryName($target), $root, $comparer)) {
            if ($Guard.Mode -eq 'DirectChildren') {
                Deny-Delete 'direct child of the protected root' $target
            }
            [void] $rootChildren.Add($target)
        }
        if (($attributes -band [IO.FileAttributes]::Directory) -ne 0) {
            [void] $scanDirectories.Add($target)
        }
    }

    if ($root -match '~[0-9]+(?:[.\\]|$)') { $root = Get-LocalPath $root }
    if ($Guard.Mode -eq 'Agent' -and $Batch.Count -ne 1) {
        Deny-Delete 'agent batch deletion' $root
    }
    foreach ($request in $Batch) {
        $literal = $request.ContainsKey('LiteralPath')
        $hasSelectionFilter = -not [string]::IsNullOrEmpty($request['Filter']) -or
            $request['Include'] -or $request['Exclude']
        $paths = if ($literal) { $request.LiteralPath } else { $request.Path }
        if ($Guard.Mode -eq 'Agent' -and (@($paths).Count -ne 1 -or $hasSelectionFilter -or
            $request['Stream'] -or (!$literal -and
            [Management.Automation.WildcardPattern]::ContainsWildcardCharacters([string]$paths)))) {
            Deny-Delete 'agent requires one explicit file' $root
        }
        foreach ($inputPath in $paths) {
            $provider = $null
            $drive = $null
            try {
                $raw = $SessionPath.GetUnresolvedProviderPathFromPSPath($inputPath, [ref] $provider, [ref] $drive)
            } catch [Management.Automation.DriveNotFoundException], [Management.Automation.ProviderNotFoundException] {
                if ($Guard.Mode -eq 'Agent') { Deny-Delete 'unresolved agent path' $inputPath }
                # The native command diagnoses an unknown provider or drive.
                continue
            }
            if ($provider.Name -ne 'FileSystem') {
                if ($Guard.Mode -eq 'Agent') { Deny-Delete 'unsupported agent provider' $inputPath }
                continue
            }
            if ($literal -or -not [Management.Automation.WildcardPattern]::ContainsWildcardCharacters($inputPath)) {
                if (-not $literal) { $raw = [Management.Automation.WildcardPattern]::Unescape($raw) }
                Add-CheckedTarget $raw
                if ($Guard.Mode -eq 'Agent' -and $request['Recurse']) {
                    Deny-Delete 'agent recursion' $inputPath
                }
                continue
            }

            # A recursive wildcard can select descendants whose locations
            # differ from a non-recursive Get-Item expansion. Inspect the
            # initial concrete directory before allowing native traversal.
            $raw = $raw.Replace('/', '\')
            if ($raw -notmatch '^[a-zA-Z]:\\') {
                Deny-Delete 'wildcard path could not be verified as a local DOS path' $raw
            }
            $anchor = $raw.Substring(0, 3)
            $parts = $raw.Substring(3).Split('\')
            $index = 0
            for (; $index -lt $parts.Length; $index++) {
                if ([Management.Automation.WildcardPattern]::ContainsWildcardCharacters($parts[$index])) { break }
                if ($parts[$index]) {
                    $anchor = [IO.Path]::Combine($anchor,
                        [Management.Automation.WildcardPattern]::Unescape($parts[$index]))
                }
            }
            $anchor = Get-LocalPath $anchor
            [void] (Assert-PathComponents $anchor)
            foreach ($part in $parts[$index..($parts.Length - 1)]) {
                if ($part -eq '.' -or $part -eq '..') {
                    Deny-Delete 'wildcard followed by a relative traversal' $inputPath
                }
            }
            $atRoot = [string]::Equals($anchor, $root, $comparer)
            if ($atRoot -and $Guard.Mode -eq 'DirectChildren') {
                Deny-Delete 'wildcard anchored at the protected root' $inputPath
            }
            if ($atRoot -and $index -eq ($parts.Length - 1) -and
                $parts[$index] -in '*', '**', '*.*' -and -not $hasSelectionFilter) {
                Deny-Delete 'selection spans the protected root contents' $inputPath
            }
            if ($request['Recurse'] -and (Test-StrictDescendant $root $anchor)) {
                Deny-Delete 'recursive wildcard above the protected root has an uncertain scope' $inputPath
            }

            $getItem = @{ Path = $inputPath; Force = $true; ErrorAction = 'Stop' }
            if (-not $request['Recurse'] -or $atRoot) {
                foreach ($key in 'Filter', 'Include', 'Exclude') {
                    if ($request.ContainsKey($key)) { $getItem[$key] = $request[$key] }
                }
            }
            try {
                $items = @(Microsoft.PowerShell.Management\Get-Item @getItem)
            } catch [Management.Automation.ItemNotFoundException] {
                $items = @()
            }
            foreach ($item in $items) {
                Add-CheckedTarget $item.FullName
            }
            if ($request['Recurse'] -and [IO.Directory]::Exists($anchor)) {
                [void] $scanDirectories.Add($anchor)
            }
        }
    }

    if ($rootChildren.Count -gt 0 -and [IO.Directory]::Exists($root)) {
        $remaining = $false
        foreach ($child in [IO.Directory]::EnumerateFileSystemEntries($root)) {
            if (-not $rootChildren.Contains($child)) { $remaining = $true; break }
        }
        if (-not $remaining) { Deny-Delete 'batch selects every child of the protected root' $root }
    }

    # Deleting a directory can recurse after confirmation, even without
    # -Recurse. Scan directory entries only for requests that could do so.
    # Buffering and preflight protect a batch from a known unsafe target.
    # They provide neither a filesystem transaction nor a race-proof lock.
    foreach ($directory in $scanDirectories) {
        $pending = [Collections.Generic.Stack[IO.DirectoryInfo]]::new()
        $pending.Push([IO.DirectoryInfo]::new($directory))
        while ($pending.Count -gt 0) {
            foreach ($child in $pending.Pop().EnumerateFileSystemInfos()) {
                if (($child.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                    Deny-Delete 'reparse point in a potentially recursive target' $child.FullName
                }
                if ($child -is [IO.DirectoryInfo]) { $pending.Push($child) }
            }
        }
    }
}

$proxyTemplate = {
    [CmdletBinding(DefaultParameterSetName='Path', SupportsShouldProcess, SupportsTransactions, ConfirmImpact='Medium')]
    param(
        [Parameter(ParameterSetName='Path', Mandatory, Position=0, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [string[]] $Path,
        [Parameter(ParameterSetName='LiteralPath', Mandatory, ValueFromPipelineByPropertyName)]
        [Alias('PSPath', 'LP')]
        [string[]] $LiteralPath,
        [string] $Filter,
        [string[]] $Include,
        [string[]] $Exclude,
        [switch] $Recurse,
        [switch] $Force,
        [Parameter(ValueFromPipelineByPropertyName)]
        [pscredential] [Management.Automation.CredentialAttribute()] $Credential,
        [string[]] $Stream,
        [switch] $DeleteKey
    )
    begin { $batch = [Collections.Generic.List[hashtable]]::new() }
    process {
        # Save the already-bound paths. Do not re-read an upstream object's
        # properties after preflight and risk a different deletion target.
        $request = @{}
        foreach ($entry in $PSBoundParameters.GetEnumerator()) {
            $value = $entry.Value
            if ($value -is [array]) { $value = $value.Clone() }
            $request.Add($entry.Key, $value)
        }
        $batch.Add($request)
    }
    end {
        $guardState = $global:PSDeleteGuardState
        if (!$guardState -or !$guardState.Validate -or !$guardState.Native) {
            throw 'DeleteGuard: missing runtime state'
        }
        $realDeletes = [Collections.Generic.List[hashtable]]::new()
        foreach ($request in $batch) {
            $simulate = if ($request.ContainsKey('WhatIf')) { [bool] $request.WhatIf } else { [bool] $WhatIfPreference }
            if (-not $simulate) { $realDeletes.Add($request) }
        }
        if ($realDeletes.Count -gt 0) {
            $validate = $guardState.Validate
            & $validate $guardState $realDeletes $ExecutionContext.SessionState.Path
        }
        $native = $guardState.Native
        foreach ($request in $batch) { & $native @request }
    }
}

# Rebind in the caller's scope on both engines. A module-bound proxy in
# Windows PowerShell 5.1 can lose the caller's local WhatIfPreference.
$proxySource = $proxyTemplate.ToString()
if ($PSVersionTable.PSEdition -eq 'Core') {
    $proxySource = $proxySource.Replace(
        'SupportsShouldProcess, SupportsTransactions, ConfirmImpact',
        'SupportsShouldProcess, ConfirmImpact')
}
$GuardState.Proxy = [scriptblock]::Create($proxySource)
