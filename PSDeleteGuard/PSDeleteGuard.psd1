@{
    RootModule = 'PSDeleteGuard.psm1'
    ModuleVersion = '0.3.0'
    GUID = 'ec514b64-cacd-43ad-931e-52d791468631'
    Author = 'PSDeleteGuard contributors'
    Description = 'Per-runspace protection against accidental Remove-Item operations on Windows.'
    PowerShellVersion = '5.1'
    CompatiblePSEditions = @('Desktop', 'Core')
    FunctionsToExport = @('Enable-DeleteGuard', 'Get-DeleteGuard', 'Disable-DeleteGuard')
    CmdletsToExport = @()
    VariablesToExport = @()
    AliasesToExport = @()
    FileList = @('PSDeleteGuard.psd1', 'PSDeleteGuard.psm1', 'Validator.ps1', 'NativePath.ps1')
    PrivateData = @{
        PSData = @{
            Tags = @('Windows', 'FileSystem', 'Remove-Item')
            Prerelease = 'alpha1'
        }
    }
}
