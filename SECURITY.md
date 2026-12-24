# Security policy

AgentDeleteGuard helps cooperative Windows agent hosts and PowerShell users avoid accidental deletion. It executes with the caller's permissions. Use a trusted module path and review changes to the module, adapter and local settings.

## Agent boundaries

The host must choose policy from trusted configuration and dispatch every relevant tool through the guard. A successful tool check only permits the original host to continue its own checks. The DeepSeek Harness adapter targets one-shot PowerShell and selected filesystem tools. Plain edits, empty or nonempty writes, third-party plugins, arbitrary code and separate terminals can still damage data. Text-based command screening may match quoted examples or miss variants. Tree delegates Bash, Git, scripting runtimes and other external programs to host policy. Only the optional strict Agent policy refuses the Bash tool and checks selected risky command strings. Multiple independent operations can remove previously selected files. Keep the module and configuration outside agent write access.

## Limits

- Protection applies to the registered runspace and recognized native `Remove-Item` lookups. Cached command objects, direct APIs, external tools, other runspaces, commands that replace the handler and unrelated filesystem operations may bypass it.
- Path checks and deletion are separate. Concurrent renames, changing links, unusual short names, provider-specific filtering and wildcard semantics can change the result. Use stable local directories on ordinary drive letters.
- Recursive checks can reject legitimate operations on linked trees, cloud placeholders, inaccessible directories and network or redirected paths. Pipeline buffering can increase memory and latency.
- `Tree` evaluates one invocation. It can refuse a move involving the last child of a protected root or a request that selects all its current direct children. Structured checks use normalized paths and can miss aliases or working-directory changes. `DirectChildren` also protects direct entries individually. Neither protects every nested file against independent deletion.
- A profile error may leave an interactive session open. Check `Get-DeleteGuard` before relying on it. Test only on synthetic data.

## Reporting

Use the repository's private vulnerability reporting feature if enabled. Otherwise request a private contact in a public issue without sensitive details. Include the version, PowerShell edition, policy mode and a minimal synthetic reproduction. Remove account names, absolute paths, credentials and real file contents.
