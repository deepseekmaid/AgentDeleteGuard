# Changelog

## 0.3.0-alpha1

The first public preview targets the official DeepSeek Harness Windows desktop runtime 0.3.0-rc.3. This is an independent community project.

- `Tree` is the default for root-only configurations. Ordinary file batches, relative-path patches, moves, empty files and recursive cleanup of build directories pass to the existing host policy.
- Checked requests that target the protected root, an ancestor or every direct child in one batch are refused.
- The adapter uses the desktop runtime's patch parser, standard registry and nested PTC tool calls. A one-shot PowerShell process registers its own guard before the command runs.
- When migrating from 0.2, specify `mode: "Agent"` to keep the restrictive policy. A nonempty `deleteWithin` with no explicit mode also selects that policy.
- The Windows integration test retries cleanup after worker disposal and checks that the fixture was removed.

See [verified configurations](docs/verification.md), [installation](adapters/dsh/README.en.md) and [security limits](SECURITY.md).
