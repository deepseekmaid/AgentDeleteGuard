# Contributing

Use synthetic fixtures and start with a clean `-NoProfile` session. Run `tests/Run.ps1` under both Windows PowerShell 5.1 and PowerShell 7. The core suite uses built-in commands only. Run `node --test tests/Agent.test.mjs` and the [official DeepSeek Harness integration suite](adapters/dsh/README.en.md). The legacy Wings test covers the opt-in restrictive policy only.

For changes affecting deletion rules, include a refusal case, an allowed control and assertions on filesystem contents. Cover both explicit and inherited preview behavior. Describe any new false positives, unsupported paths or startup work. Keep PowerShell source ASCII-compatible for 5.1.

Before releasing, verify the manifest, review the license and source ownership, inspect the archive for private paths and secrets, and run the suite from the extracted archive. Exclude local settings, personal signing material, backups and generated test trees. Report only the engines and policies actually tested.
