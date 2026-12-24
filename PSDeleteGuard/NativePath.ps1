param([Parameter(Mandatory)] [hashtable] $GuardState)

$name = [Reflection.AssemblyName]::new('PSDeleteGuard.PathBindings')
$access = [Reflection.Emit.AssemblyBuilderAccess]::Run
$assembly = if ($PSVersionTable.PSEdition -eq 'Desktop') {
    [AppDomain]::CurrentDomain.DefineDynamicAssembly($name, $access)
} else {
    [Reflection.Emit.AssemblyBuilder]::DefineDynamicAssembly($name, $access)
}
$module = $assembly.DefineDynamicModule($name.Name)
$builder = $module.DefineType('PSDeleteGuard.PathBindings',
    [Reflection.TypeAttributes]'Public, Abstract, Sealed')
foreach ($api in 'GetLongPathNameW', 'QueryDosDeviceW') {
    $method = $builder.DefinePInvokeMethod($api, 'kernel32.dll',
        [Reflection.MethodAttributes]'Public, Static, PinvokeImpl',
        [Reflection.CallingConventions]::Standard, [uint32],
        [type[]] @([string], [Text.StringBuilder], [uint32]),
        [Runtime.InteropServices.CallingConvention]::Winapi, [Runtime.InteropServices.CharSet]::Unicode)
    $method.SetImplementationFlags([Reflection.MethodImplAttributes]::PreserveSig)
}
$GuardState.PathApi = $builder.CreateType()
