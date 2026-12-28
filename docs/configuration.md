# Configuration

No configuration is required: the defaults are safe. Settings are environment variables, usually
set in the `env` block of your [MCP client config](installation.md#settings).

Invalid values stop the server at startup with a message naming the variable. Nothing silently
falls back to a default.

## Destinations

| Env var                                     | Default   | Meaning                                                                                                                                                                    |
| ------------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SAFE_FETCH_ALLOWLIST`                      | _(empty)_ | Comma-separated hosts or `*.domain` wildcards. When set, only matching hosts are allowed                                                                                   |
| `SAFE_FETCH_DENYLIST`                       | _(empty)_ | Comma-separated hosts or `*.domain` wildcards that are always refused. Wins over the allowlist                                                                             |
| `SAFE_FETCH_ALLOW_LOCAL`                    | `false`   | Allow loopback/RFC-1918 targets (never allows metadata/link-local)                                                                                                         |
| `SAFE_FETCH_HTTPS_ONLY`                     | `false`   | Refuse plain `http://` URLs and redirect hops                                                                                                                              |
| `SAFE_FETCH_ALLOW_HTTPS_DOWNGRADE`          | `false`   | Follow `https://` → `http://` redirects (refused by default)                                                                                                               |
| `SAFE_FETCH_ALLOWED_PORTS`                  | _(any)_   | Comma-separated destination ports, e.g. `443,8443`. Default ports count (`:80`, `:443`)                                                                                    |
| `SAFE_FETCH_ROBOTS` / `--ignore-robots-txt` | `respect` | `respect` checks robots.txt for each site and redirect hop; `ignore` skips it                                                                                              |
| `SAFE_FETCH_SECRETS_IN_URL`                 | `warn`    | `block` refuses a URL containing a known kind of credential before anything is sent, unless a page offered that exact link (stdio mode); `warn` fetches it and adds a hint |

## Limits

| Env var                     | Default   | Meaning                                                                                 |
| --------------------------- | --------- | --------------------------------------------------------------------------------------- |
| `SAFE_FETCH_MAX_BYTES`      | `5000000` | Response size cap. The tool's `max_bytes` argument can lower it, never raise it         |
| `SAFE_FETCH_TIMEOUT_MS`     | `10000`   | Total deadline per fetch, across DNS, connect, body and all redirects                   |
| `SAFE_FETCH_MAX_REDIRECTS`  | `5`       | Redirect hop limit (0–20; 0 disables redirects)                                         |
| `SAFE_FETCH_MAX_CONCURRENT` | `16`      | Outbound requests at once, overall. Extra requests wait, within `SAFE_FETCH_TIMEOUT_MS` |
| `SAFE_FETCH_MAX_PER_HOST`   | `4`       | Outbound requests at once to one host                                                   |

## Caching

| Env var                        | Default    | Meaning                                                                                                             |
| ------------------------------ | ---------- | ------------------------------------------------------------------------------------------------------------------- |
| `SAFE_FETCH_SNAPSHOT_TTL_MS`   | `300000`   | How long a long page stays readable in chunks from one version. `0` downloads it again for every chunk              |
| `SAFE_FETCH_CACHE_TTL_MS`      | `0` (off)  | Reuse responses this long. Every cache hit re-runs the full guard; stale entries revalidate with ETag/Last-Modified |
| `SAFE_FETCH_CACHE_MAX_ENTRIES` | `100`      | Cache entry limit (LRU)                                                                                             |
| `SAFE_FETCH_CACHE_MAX_BYTES`   | `20000000` | Total cached body bytes                                                                                             |

## Identity, logging and compatibility

| Env var                                  | Default                                       | Meaning                                                                        |
| ---------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------ |
| `SAFE_FETCH_USER_AGENT` / `--user-agent` | `safe-fetch-mcp-server/<version> (+repo URL)` | User-Agent on every request. Its leading name is what robots.txt groups match  |
| `SAFE_FETCH_LOG_FORMAT`                  | `text`                                        | `json` writes one JSON object per audit line to stderr                         |
| `SAFE_FETCH_COMPAT_TOOL` / `--compat`    | `false`                                       | Also expose the reference server's `fetch` tool and prompt (drop-in migration) |

## PDFs

| Env var          | Default | Meaning                                                            |
| ---------------- | ------- | ------------------------------------------------------------------ |
| `SAFE_FETCH_PDF` | `false` | Return the text of PDFs. Needs the optional package `pdfjs-dist` 6 |

The PDF reader isn't installed by default, because it's about 75 MB with its own optional parts. Add it
next to the server in your client config:

```json
{
  "command": "npx",
  "args": [
    "-y",
    "-p",
    "pdfjs-dist@6",
    "-p",
    "safe-fetch-mcp-server",
    "safe-fetch-mcp-server"
  ],
  "env": { "SAFE_FETCH_PDF": "true" }
}
```

If the package is missing or a different major version, the server stops at startup and says so. Many
PDFs are over the default 5 MB limit, and a PDF that was cut off usually can't be read at all, so you
may want a higher `SAFE_FETCH_MAX_BYTES` and `SAFE_FETCH_TIMEOUT_MS`.

## HTTP transport

| Env var                           | Default     | Meaning                                                                                                    |
| --------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------- |
| `TRANSPORT` / `--http` flag       | stdio       | Switch to Streamable HTTP                                                                                  |
| `HOST`                            | `127.0.0.1` | HTTP bind address. A non-loopback address needs `SAFE_FETCH_HTTP_TOKEN` or `SAFE_FETCH_HTTP_INSECURE=true` |
| `PORT`                            | `3000`      | HTTP port                                                                                                  |
| `SAFE_FETCH_HTTP_TOKEN`           | _(empty)_   | Bearer token required on `POST /mcp`, at least 16 characters                                               |
| `SAFE_FETCH_HTTP_INSECURE`        | `false`     | Allow a non-loopback bind with no token, when your own proxy handles authentication                        |
| `SAFE_FETCH_ALLOWED_HOSTS`        | _(empty)_   | Extra hostnames accepted in the `Host` header, such as your proxy's public name                            |
| `SAFE_FETCH_ALLOWED_ORIGINS`      | _(empty)_   | Comma-separated Origin allowlist (CORS) for HTTP mode                                                      |
| `SAFE_FETCH_TRUST_PROXY`          | `0`         | Number of reverse proxies in front of the server, so rate limits apply per client                          |
| `SAFE_FETCH_RATE_LIMIT_MAX`       | `60`        | Requests per window, per IP (HTTP mode)                                                                    |
| `SAFE_FETCH_RATE_LIMIT_WINDOW_MS` | `60000`     | Rate-limit window                                                                                          |

## HTTP mode on a network

HTTP mode listens on loopback by default. Binding anywhere else without a token stops the server
at startup, because anyone who could reach it could make it fetch URLs:

```bash
HOST=0.0.0.0 \
SAFE_FETCH_HTTP_TOKEN="$(openssl rand -hex 32)" \
SAFE_FETCH_ALLOWED_HOSTS=mcp.example.com \
SAFE_FETCH_TRUST_PROXY=1 \
npx -y safe-fetch-mcp-server --http
```

Clients send `Authorization: Bearer <token>`. Put TLS in front of the server, because over plain
HTTP the token can be read on the network. Set `SAFE_FETCH_TRUST_PROXY` to the exact number of
proxies: too low and all clients share one rate limit, too high and a client can forge its address.
