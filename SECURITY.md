# Security Policy

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately through GitHub's Private Vulnerability Reporting:
1. Open the repository's **Security** tab on GitHub (`https://github.com/wrong-nebula/sculta/security/advisories/new`).
2. Describe the affected component (`alchemesh` CLI, `alchemesh-mcp`, `alchemesh-server`, `alchemesh-cad`, `alchemesh-print`, or the `alchemesh` npm/WASM package), reproduction steps, and potential impact.

We will acknowledge reports and coordinate a fix before public disclosure.

## Hardening Defaults for Agents & Servers

- **MCP file-access confinement:** Start `alchemesh-mcp` (native or `npx -y -p alchemesh alchemesh-mcp`), `alchemesh-cad --mcp`, and `alchemesh-print --mcp` with `--root <project-dir>` (repeatable) or `ALCHEMESH_MCP_ROOT=<dir>` whenever an agent may process untrusted inputs.
- **CLI filesystem sandboxing:** Pass `--no-fs` (or `--fs-root <dir>`) when evaluating untrusted scripts via `alchemesh eval`.
- **Release verification:** Static release archives ship with `.sha256` checksums, and npm releases are published with `--provenance` attestations from GitHub Actions.
