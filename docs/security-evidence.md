# Security evidence

How `safe-fetch-mcp-server` maps against the [OWASP MCP Top 10](https://owasp.org/www-project-mcp-top-10/)
(2025), and what automated scanning found. The threat matrix and its tests are in
[`threat-model.md`](threat-model.md). To report a vulnerability, see
[`SECURITY.md`](../SECURITY.md).

Scanners and checklists are a smoke test, not proof of security. What the server does
**not** guarantee is listed in [`threat-model.md`](threat-model.md#not-guaranteed).

## OWASP MCP Top 10 (2025) mapping

| #     | Risk                                                 | Status                      | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----- | ---------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MCP01 | Token Mismanagement & Secret Exposure                | ✅ N/A by design            | The server holds no credentials of its own. URLs with embedded userinfo (`user:pass@host`) are rejected outright, before any processing — see `urlPolicy.ts`. stdio logging is stderr-only, never stdout (the protocol channel), so nothing can leak into transport traffic.                                                                                                                                                                            |
| MCP02 | Privilege Escalation via Scope Creep                 | ✅ N/A by design            | One read-only tool, `fetch_url` (`readOnlyHint: true`, `destructiveHint: false`), plus an optional `fetch` alias with `--compat` that uses the same guard. There are no sessions or permission levels that could creep, and tool arguments can never widen operator policy.                                                                                                                                                                             |
| MCP03 | Tool Poisoning                                       | ✅ Mitigated                | Single first-party tool, description and schema fully controlled in-repo. No dynamic tool loading.                                                                                                                                                                                                                                                                                                                                                      |
| MCP04 | Software Supply Chain Attacks & Dependency Tampering | ✅ Mitigated                | No third-party IP-classification library is used for the security-critical CIDR/IPv6 logic (the `ip` npm package shipped an SSRF-bypass CVE) — it's hand-written and unit-tested instead. `package-lock.json` is committed for reproducible installs, CI fails on any `npm audit` advisory, and Dependabot opens weekly update PRs. The runtime dependencies are few and listed in `package.json`.                                                      |
| MCP05 | Command Injection & Execution                        | ✅ N/A by design            | The server never executes a shell command or spawns a process from any input, ever.                                                                                                                                                                                                                                                                                                                                                                     |
| MCP06 | Intent Flow Subversion                               | ⚠️ Partially mitigated      | Fetched content is attacker-controllable. Every successful `fetch_url` response is framed with an explicit "untrusted data, not instructions" notice (`frameAsUntrustedData` in `tools/fetchUrl.ts`), including paginated chunks. A label does not stop a model from following injected text: the consuming application still needs its own prompt-injection defenses.                                                                                  |
| MCP07 | Insufficient Authentication & Authorization          | ⚠️ Partially mitigated      | stdio mode relies on process-level trust (standard for local MCP servers). HTTP mode listens on loopback by default, and binding anywhere else fails at startup unless `SAFE_FETCH_HTTP_TOKEN` is set or `SAFE_FETCH_HTTP_INSECURE=true` opts out. The token check is constant-time and rate-limited, alongside Host and Origin validation. It is one shared token, with no users, scopes, OAuth or TLS, so put TLS in front of any network deployment. |
| MCP08 | Lack of Audit and Telemetry                          | ✅ Mitigated                | Every `fetch_url` invocation — allowed or refused — now logs a structured line to stderr with the URL, outcome, and (if refused) the reason, sufficient for SSRF forensics. Resolved addresses and socket errors appear only in this log, never in the result returned to the model. See `tools/fetchUrl.ts`.                                                                                                                                           |
| MCP09 | Shadow MCP Servers                                   | ℹ️ Organizational, not code | This is a deployment-governance risk, not something the server itself can enforce. If you run this remotely, register it in your org's approved-tool inventory rather than letting it run as an unlisted shadow deployment.                                                                                                                                                                                                                             |
| MCP10 | Context Injection & Over-Sharing                     | ✅ Mitigated                | A fresh MCP server is created per HTTP request, with no sessions. Page snapshots and the optional response cache are shared by all callers of one process, but hold only fetched pages. The server sends no caller credentials, so there is no per-user content to leak, and each reuse re-runs the guard.                                                                                                                                              |

## Threat-matrix validation

Every row of the threat matrix has a regression test. The mapping from row to spec file is
in [`threat-model.md`](threat-model.md#threat-matrix).

## External scanner validation

_Run on 30 December 2026 with [agent-audit-kit](https://github.com/sattyamjjain/agent-audit-kit) 0.7.18
(876 rules), on a clean checkout of v0.8.0. Version 0.7.17 (869 rules) reports the same findings.
Re-run before quoting these numbers for a later release._

Clean checkouts keep local, untracked files out of the result.

| Run                          | Critical | High | Medium | Low | Total reported |
| ---------------------------- | -------- | ---- | ------ | --- | -------------- |
| v0.6.0, scanner 0.6.31       | 1        | 5    | 6      | 5   | 17             |
| After the Brotli fix, 0.6.31 | 0        | 5    | 6      | 5   | 16             |
| **v0.8.0, scanner 0.7.18**   | 0        | 0    | 5      | 6   | 11             |

**No critical or high findings, but the result isn't clean:** one low finding was accurate, and is fixed below.
The five highs from the November scan were false positives, and the scanner's maintainer
[fixed them in 0.7.17](https://github.com/Sanoy24/safe-fetch-mcp-server/issues/84). Our config
accepts one risk, AAK-ANTHROPIC-SDK-001 (using stdio), and `.agent-audit-kit.yml` says why.

### Fixed after v0.8.0: the minimum Node versions were behind

**AAK-RUNTIME-ADV-001 (low).** In v0.8.0, `engines` accepts Node 22.23.4, 24.22.1 and 26.12.1. Node has
since published two security releases, on 11 November and 9 December 2026, with fixes in HTTP/2, TLS and
crypto. The next release requires 22.24.0+, 24.24.0+ or 26.15.0+. npm only warns about `engines`, so
**check your own Node version**. We haven't assessed each fix against this server.

### Fixed in v0.6.1: a real vulnerability

**AAK-RUNTIME-ADV-001 (critical): Node's Brotli decoder (CVE-2026-111497).** Confirmed in Node's
release notes, which rate it High. This server decompresses what sites send, so a hostile page could
reach the out-of-bounds write on an unpatched Node, and `engines` allowed unpatched versions. Now, on
an affected Node, the server neither offers nor decodes Brotli and warns at startup, and `engines`
requires a patched release. See threat-model row 33.

### Other medium and low findings

| Finding                                                 | Status         | Reason                                                                                                                                                           |
| ------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AAK-MCP-005 (twice), AAK-MCP-007, npx without a version | Accepted       | The example config and `server.json` use the install method most clients document. Pin `safe-fetch-mcp-server@x.y.z` if you want updates to be a deliberate step |
| AAK-COMPOSE-003, skill capabilities                     | Accepted       | The skill tells an agent how to use this server's tool. It has no scripts of its own                                                                             |
| AAK-OAUTH-3P-001, depends on an MCP SDK                 | Accepted       | Fires for any MCP project. This project uses no OAuth                                                                                                            |
| AAK-OAUTH-008, no OAuth discovery (twice)               | Accepted       | HTTP mode has a static bearer token, not OAuth, as the threat model states                                                                                       |
| AAK-SUPPLY-005, 290 lockfile entries                    | Accepted       | Most are development tools. The limit is the scanner's own threshold of 200                                                                                      |
| AAK-STARTUP-HOOK-NPM-INSTALL-001, fsevents              | Accepted       | An optional, development-only, macOS-only package. Nothing with an install script is in the published dependencies                                               |
| AAK-MCP-TOOLS-LIST-UNBOUNDED-001                        | False positive | The smoke test reading the tool list of the package it just built                                                                                                |

### Reproduce

```bash
git clone --branch v0.8.0 https://github.com/Sanoy24/safe-fetch-mcp-server.git && cd safe-fetch-mcp-server
uvx agent-audit-kit@0.7.18 scan . --config .agent-audit-kit.yml --format json -o result.json
```

On Windows, set `PYTHONUTF8=1` first if the console reports a `charmap` error.

Details of the earlier scans, of v0.1.0 and v0.6.0, are in this file's git history.
