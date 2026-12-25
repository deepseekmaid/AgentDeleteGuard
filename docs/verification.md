# Windows verification for 0.3.0-alpha1

On 2026-12-17 an offline Windows 10 build 19045 guest ran the integration suite against the Windows x64 desktop payload from the [DeepSeek Harness download page](https://www.deepseek.com/en/harness/). The downloaded installer's Windows signature validated. The payload reported `0.3.0-rc.3`.

| Guest engine | Core suite | Standard | PTC | Cleanup |
| --- | --- | --- | --- | --- |
| Windows PowerShell 5.1.19041.2673 | Passed | Passed | Passed | Confirmed |
| PowerShell 7.7.0 | Passed | Passed | Passed | Confirmed |

Each engine ran the packaged tool services under `workspace-write` in an independent Cordis context. Synthetic directories held all deletion targets. The test used a process-local execution policy override for the unsigned source.

- Literal requests targeting the protected directory and its parent were refused before starting a PowerShell child.
- The child refused a dynamically bound root. A mixed request preserved its earlier file. A patch selecting all current direct children was refused.
- Real arrays, pipelines, wildcard selections, relative multi-file patches, empty writes, file moves and recursive build cleanup completed. The suite checked resulting files and retained marker content.
- An earlier run hit a Windows permission error during fixture cleanup. After adding retry and verifying absence, both integration processes exited successfully in a new guest.

The suite exercises bundled services and local child processes. It excludes GUI interaction, live model traffic, persistent PTYs and other execution hosts. GitHub Actions runs the standalone core and policy suites. The desktop test requires a local installation and is documented in the [integration guide](../adapters/dsh/README.en.md).

## Fingerprints

SHA-256 values from the final guest receipt for the integration path follow. Compare against the attached release ZIP after extraction.

```text
dcbf67539bfa5386291c5f17e3f4b4de7800f26c7bdf5cf98d2f3e8b97ce1d54  tests/DSH.mjs
81c7c5dbdabc2a1c363c481bd97c298a5e8761628395fb5143435f613bf682d3  adapters/dsh/host.mjs
a63a96a886cc06da0a7ad8de72084ae13a3847bf491b26400a3afa4fc7ba92b2  agent/guard.mjs
d4fa803b8f4487441dc8799720c617b4e77203e9caabf3207ada7f850dc829cf  PSDeleteGuard/Validator.ps1
```
