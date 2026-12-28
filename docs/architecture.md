# Architecture

Every outbound request, including every redirect hop, goes through the same pipeline in
`src/security/`. There is deliberately no second fetch path: a guard applied on first load but
skipped by a recurring poller was a real 2026 CVE in another server.

```mermaid
flowchart TD
    A[Agent calls fetch_url] --> B[Validate arguments with Zod]
    B --> C[URL policy: scheme, credentials, host and port rules]
    C --> D[Resolve DNS once and classify every IP]
    D -->|any address blocked| R[Refuse with POLICY_REJECTED]
    C -->|not allowed| R
    D -->|all allowed| E[Connect to the pinned IP]
    E -->|redirect| C
    E -->|response| F[Enforce byte cap and deadline]
    F --> G[Convert to markdown in a worker thread]
    G --> H[Frame as untrusted data and return]
```

## Request pipeline

1. **Zod validation** rejects malformed input immediately.
2. **`urlPolicy`** enforces the scheme allowlist (`http`/`https` only) and rejects embedded
   userinfo (`user:pass@host`).
3. **`resolveAndPin`** resolves the hostname once, validates _every_ resolved IP against explicit
   blocked ranges, then pins the connection to the validated addresses. This is what defeats DNS
   rebinding.
4. **Blocked?** Refuse with an actionable error, never a stack trace. **Clear?** Connect to the
   pinned IP.
5. **Redirect received?** Step 2 runs again on the `Location` header, from scratch, through the
   same code path as the original request.
6. **Final response.** The byte cap and deadline are enforced, HTML is converted to clean markdown,
   and the result is framed as untrusted data before it reaches the agent.

Cached responses and page snapshots skip the network request, not the guard: each reuse re-checks
the stored redirect chain.

## Source layout

| Path              | Responsibility                                                            |
| ----------------- | ------------------------------------------------------------------------- |
| `src/index.ts`    | Entry point. Picks stdio or HTTP                                          |
| `src/server.ts`   | Creates the MCP server and registers tools                                |
| `src/httpApp.ts`  | Streamable HTTP: token, Host and Origin checks, rate limit                |
| `src/config.ts`   | Parses and validates settings                                             |
| `src/tools/`      | `fetch_url`, and the optional `fetch` compatibility tool                  |
| `src/security/`   | The guard and `safeFetch`, the only outbound request path                 |
| `src/content/`    | Extraction, hidden-text removal, markdown conversion, sections, snapshots |
| `src/auditLog.ts` | Audit lines on stderr                                                     |
| `test/`           | Specs, including one or more for every row of the threat matrix           |

See the [threat model](threat-model.md) for the attacks behind each step.
