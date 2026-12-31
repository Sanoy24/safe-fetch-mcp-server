# Changelog

All notable changes to this project are documented in this file.
Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
this project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed

- **Requires a newer Node:** 22.24.0+, 24.24.0+ or 26.15.0+, for Node's November and December 2026
  security releases. Older versions still run, as npm only warns about this. Upgrade anyway: the fixes
  include TLS and HTTPS, which this server uses for every `https` page.

## [0.8.0] - 2026-12-28

0.7.0 was never published to npm, so for npm users this release also brings the leak guard and the demo.

### Added

- **Quote receipts:** `fetch_url` takes `quote`, checks that it's really on the page, and returns
  `quoteFound`, the passage around it, and `quoteLink`, which opens the page at the quote.
- **Two-faced page check:** `fetch_url` takes `compare_html`. When a site sends markdown, it also
  requests the HTML browsers get, returns `htmlComparison` and the text that is only in the markdown,
  and adds the hint `suspicious-markdown-only-text` if that text reads like instructions to an AI.
- **PDF text (opt-in):** with `SAFE_FETCH_PDF=true` and the optional package `pdfjs-dist`, `fetch_url`
  returns a PDF's text under `## Page N` headings, with `pdfPages` and `pdfPagesRead`. `quote` links
  to the page. PDFs are read in a worker with time and memory limits, no network access and no native
  code. Scanned PDFs get the hint `pdf-has-no-text`.

### Changed

- With PDF reading off, the refusal for a PDF says how to turn it on.

## [0.7.0] - 2026-12-28

### Added

- **Leak guard:** results carry `possible-secret-in-url` when a requested URL
  contains a known kind of credential, even encoded, and `url-leak-budget-exceeded` when the links
  followed on one site could spell out private data (stdio mode). Both are warnings
  by default; `SAFE_FETCH_SECRETS_IN_URL=block` refuses URLs with known credentials before anything
  is sent. The audit log gains `leakSecret`, `leakBits`, `leakLinkBits` and `leakTypedBits`, and
  URLs holding secrets are redacted.
- **Demo:** `npx safe-fetch-mcp-server demo` attacks the server with a harmless local site and shows
  what is refused, and what isn't.

## [0.6.1] - 2026-11-06

### Security

- **Node's Brotli decoder bug (CVE-2026-111497):** a hostile page could reach this out-of-bounds write,
  because the server decompresses what sites send. On an affected Node, the server no longer offers or
  decodes Brotli and warns at startup. Other compression still works.

### Changed

- **Requires a patched Node:** 22.23.4+, 24.22.1+ or 26.12.1+. Older versions still run with Brotli
  turned off, as npm only warns about this. Upgrade anyway: these Node releases fix other
  vulnerabilities too.

## [0.6.0] - 2026-11-06

### Security

- **Fixed a denial of service: slow-to-convert pages blocked the server past the deadline.**
  HTML-to-markdown cost grew quadratically (about 18 s for 2 MB of plain paragraphs), on the
  main thread, after `SAFE_FETCH_TIMEOUT_MS` had stopped applying. Conversion now runs in a
  worker thread with a hard time and memory limit, and large pages convert in batches. Over
  budget returns the new error code `PROCESSING_LIMIT`.
- **Invisible text:** Unicode tag characters ("ASCII smuggling"), soft hyphens, U+061C and stray
  variation selectors are now removed, everywhere including `format: "raw"` and page metadata.
  Emoji sequences and joiners needed by Arabic-script and Indic text are now kept (they were
  being damaged).
- **Hidden elements:** also removes `font-size:0`, `opacity:0`, off-screen positioning,
  zero-size clipping, simple page `<style>` rules and common visually-hidden classes. A safety
  limit stops these heuristics removing most of a page. Comments and hidden HTML are removed
  from server-rendered markdown, leaving code untouched. The docs no longer claim hidden text
  is always removed: this is best effort.
- **Metadata** is cleaned the same way; instruction-like values are dropped, with the new hint
  `suspicious-metadata-removed`.
- **Unsafe links and images:** `javascript:`, `data:` and similar links become plain text.
- **Framing:** page text now sits between random per-response start and end markers.
- **More addresses blocked:** the Azure platform address `168.63.129.16` and Oracle's legacy
  metadata address `192.0.0.192` are now never allowed, and `192.88.99.0/24`, `3fff::/20` and the
  rest of `2001::/23` are treated as non-public.
- **Audit log:** credentials from a refused URL (`user:pass@host`) were written to the log. They're
  now removed.
- **HTTP mode authentication:** new optional bearer token, `SAFE_FETCH_HTTP_TOKEN`, compared in
  constant time and rate-limited.

### Added

- **robots.txt** is checked for each site and redirect hop (RFC 9309), with new error codes
  `ROBOTS_DISALLOWED` and `ROBOTS_UNAVAILABLE`. Set `SAFE_FETCH_ROBOTS=ignore` or
  `--ignore-robots-txt` to turn it off.
- **Reading part of a page:** `json_pointer` returns one value from a JSON response, `section` returns
  one heading and what's under it, and `outline` lists the headings with offsets. New error code
  `SELECTION_NOT_FOUND`.
- `SAFE_FETCH_USER_AGENT` and `--user-agent`.
- **Stable pagination:** later chunks of a long page read the same version as the first, without
  downloading it again, for up to five minutes (`SAFE_FETCH_SNAPSHOT_TTL_MS`). `fromSnapshot` marks them.
- **Outbound concurrency limits:** `SAFE_FETCH_MAX_CONCURRENT` (16) and `SAFE_FETCH_MAX_PER_HOST` (4).
  Extra requests wait, and the wait counts against the timeout. The page conversion queue is bounded too.
- `retryAfterSeconds` in `structuredContent` for a 429 or 503 that says how long to wait. Values over
  a day are ignored.
- The audit log now records invalid input (where it was wrong, never the values), every redirect
  hop including a refused target, and the address connected to. None of this reaches the model.
- `SAFE_FETCH_ALLOWED_HOSTS`, so HTTP mode works behind a real hostname, which previously got a 403.
- `SAFE_FETCH_TRUST_PROXY`, so rate limits apply per client behind a reverse proxy.

### Changed

- **Moved to MCP SDK v2**, and now serves the 2026-07-28 protocol over stdio and HTTP. 2025-era
  clients keep working, which tests check with the real v1 client on both transports.
- **Breaking: robots.txt is respected by default,** so URLs a site disallows are now refused.
- The default User-Agent now includes the version and the project URL.
- **Breaking: HTTP mode won't start on a non-loopback address without `SAFE_FETCH_HTTP_TOKEN`.** It
  used to print a warning and serve anyway. If your own proxy handles authentication, set
  `SAFE_FETCH_HTTP_INSECURE=true`.
- **Images are replaced with their alt text by default** (`[Image: alt]`). Pass `images: "keep"`
  for http(s) images as markdown.

### Fixed

- An empty HTML response returned `INTERNAL_ERROR` with a "Refused" message, making a plain HTTP
  500 look like a security refusal. It now returns the real status. Internal errors no longer say
  "Refused".
- Paging could split an emoji in two.
- HTTP mode could leak a per-request server if the response ended before the handler returned.
- A host with several addresses failed outright if the first was unreachable, for example an IPv6
  answer on a network without IPv6. Every validated address is now tried, so pinning still holds.
- `<meta charset>` and UTF-16 byte order marks are now honoured when the header names no charset.
- YAML front matter no longer uses up `max_chars`. It's removed from the text and kept as metadata.

## [0.5.0] - 2026-10-31

### Security

- Updated dependencies to clear every `npm audit` advisory, including a **high-severity
  `body-parser` denial of service** that was reachable in HTTP mode (2.3.0 → 2.4.0), plus
  `fast-uri` and `@hono/node-server`. Dev tooling is clean too.

### Changed

- **`fetch_url` now returns the main content by default** instead of the whole page.
  Pass `extract: "full"` for the previous behaviour. The compat `fetch` tool also defaults
  to main content, which matches the reference server's readability-based extraction.

### Added

- Hidden-content stripping: elements a human can't see (`hidden`, `aria-hidden`, inline
  `display:none` / `visibility:hidden`, `<template>`) and zero-width or bidi-control characters
  are removed before conversion, in every mode except `raw`. They're a known prompt-injection
  channel.
- `hints` in `structuredContent`: `suspicious-hidden-content-removed` (hidden text looked
  like instructions to an AI; it fired on 0 of 14 ordinary benchmark pages) and
  `likely-requires-javascript` (empty app shell).
- A CI guard that fails if any tracked source file contains literal invisible or
  bidi-control characters (Trojan Source, CVE-2021-42574).
- Main-content extraction (`extract: "main" | "full"`) using Mozilla Readability on a
  linkedom DOM. Neither library has network access. Chosen by a benchmark on 14 real
  pages: 44% less text overall, 75% less on Wikipedia. It falls back to the full page
  (`extraction: "fallback-full"`) when extraction returns almost nothing from a
  substantial page, loses most code blocks, or the DOM exceeds 30,000 elements.
- Page metadata in `structuredContent`: `title`, `description`, `byline`, `lang`,
  `canonicalUrl`, `publishedAt`, `siteName`, also read from the YAML front matter of
  server-rendered markdown. These come from the page, so each field is capped at 300
  characters with control characters stripped.
- `extraction` in `structuredContent`: `main`, `full`, `fallback-full` or `none`.
- Compressed responses: requests accept gzip, br and deflate, including raw deflate,
  which is detected automatically. The body is decompressed while streaming, and
  `SAFE_FETCH_MAX_BYTES` applies to the **decompressed** size, so a decompression bomb stops
  at the cap. `bytes` reports decompressed bytes.
- New error code `INVALID_RESPONSE` (not retryable), for corrupt compressed bodies or an
  encoding the server never asked for.

## [0.4.1] - 2026-10-20

### Fixed

- **Page text was missing in some clients.** Clients that show the model only
  `structuredContent` (Claude Code, for one) received the metadata but **not the page
  text**, so agents couldn't read anything. This affected 0.2.0–0.4.0. `structuredContent`
  now carries the framed page text (`text`) and, on errors, the refusal `message`,
  identical to the text content block. Verified end to end through Claude Code.
- The stdio server no longer crashes with an `EPIPE` stack trace when a client
  disconnects mid-request. It exits cleanly.

## [0.4.0] - 2026-10-20

### Added

- Markdown content negotiation: requests send `Accept: text/markdown` first, so sites
  that support it (Cloudflare "Markdown for Agents", Vercel, HackMD) return
  server-rendered markdown, passed through untouched. In a real check, a Cloudflare docs
  page was 176 KB as HTML and 16 KB as markdown. A site-reported `x-markdown-tokens`
  count is exposed as `markdownTokens`.
- `*.domain` wildcards in `SAFE_FETCH_ALLOWLIST` (subdomains at any depth, not the
  apex), and a new `SAFE_FETCH_DENYLIST` that wins over the allowlist. Matching
  ignores case and trailing dots, and Unicode entries are normalized to punycode.
- Drop-in compatibility with the reference `mcp-server-fetch`: `--compat` (or
  `SAFE_FETCH_COMPAT_TOOL=true`) adds a `fetch` tool with the same arguments
  (`url`, `max_length`, `start_index`, `raw`) and the same `fetch` prompt. It's a thin
  adapter over `fetch_url`, with the same guard, limits and error codes. Off by default.
- Public SSRF test vectors (`docs/test-vectors.md`, `test/vectors.spec.ts`): 51
  bypass classes from real fetch-server CVEs, each required to fail with
  `POLICY_REJECTED`. Metadata-class vectors are also re-run with
  `SAFE_FETCH_ALLOW_LOCAL=true`.

### Changed

- `SAFE_FETCH_ALLOWLIST` entries are now validated at startup. An entry that isn't a
  host or `*.host` (e.g. `https://example.com` or `example.com:8080`) stops the server
  with a message naming the variable. Before, it was silently kept and never matched.

## [0.3.0] - 2026-10-19

### Security

- **HTTPS → HTTP redirects are refused by default.** Set
  `SAFE_FETCH_ALLOW_HTTPS_DOWNGRADE=true` to allow them.
- TLS SNI is no longer sent for IP-literal hosts (RFC 6066).
- HTTP mode no longer echoes a rejected `Origin` header back in the error.

### Added

- `SAFE_FETCH_HTTPS_ONLY`: refuse plain `http://` URLs and hops.
- `SAFE_FETCH_ALLOWED_PORTS`: restrict destination ports, checked on every hop.
- Opt-in response cache (`SAFE_FETCH_CACHE_TTL_MS`, `_MAX_ENTRIES`, `_MAX_BYTES`).
  It's bounded (LRU by entry count and bytes), honours `no-store`/`private`/`max-age`,
  and revalidates stale entries with ETag/Last-Modified. Every hit re-runs the full guard
  on the stored redirect chain. Results report `fromCache`.
- `SAFE_FETCH_LOG_FORMAT=json` for structured audit logs on stderr.

## [0.2.0] - 2026-10-19

### Added

- Stable error codes: failures return `structuredContent.error = { code, retryable }`
  (`POLICY_REJECTED`, `TIMEOUT`, `DNS_RESOLUTION_FAILED`, ...). Policy rejections
  are never retryable.
- `fetch_url` declares an `outputSchema`.
- Paging: a new `max_chars` argument (default 20000), plus `totalChars`, `startIndex`
  and `nextStartIndex` in results, and a continuation note in the text.
- A startup warning when HTTP mode binds a non-loopback address.
- Graceful shutdown on SIGINT/SIGTERM in HTTP mode.
- `safe-web-fetch` companion agent skill (`skills/safe-web-fetch`), attached to
  each GitHub release as a zip.
- Release workflows: npm staged publishing (trusted publisher, provenance, human
  approval on npmjs.com), then a post-approval workflow that publishes to the MCP
  Registry and creates the GitHub release. See `RELEASING.md`.
- CI runs a clean-install smoke test: it packs the tarball, installs it in an empty
  directory, and drives the binary over stdio.

### Security

- Block Alibaba Cloud metadata (`100.100.100.200`), which was fetchable under the
  default config, and make AWS IPv6 IMDS (`fd00:ec2::254`) never bypassable. It
  previously sat in the ULA tier that `SAFE_FETCH_ALLOW_LOCAL=true` unlocks.
- Unwrap NAT64 (`64:ff9b::/96`) and 6to4 (`2002::/16`) addresses and check the
  embedded IPv4, so `64:ff9b::a9fe:a9fe` can no longer reach `169.254.169.254`.
- Block CGNAT, multicast, reserved/broadcast, benchmarking, documentation and other
  IANA special-purpose ranges. IPv6 is public only within global unicast `2000::/3`.
- `SAFE_FETCH_TIMEOUT_MS` is now one total deadline covering DNS, connect, headers
  and body across all redirect hops. It was a per-socket idle timer, which a
  slow-drip server could hold open indefinitely.
- The `max_bytes` tool argument can only lower `SAFE_FETCH_MAX_BYTES`, not raise it.
- Refusal messages no longer include resolved IP addresses or raw socket errors.
  That detail is written to the stderr audit log only.

### Fixed

- The `Host` header now includes a non-default port.
- Non-text responses (images, PDFs, ...) are refused with `UNSUPPORTED_CONTENT_TYPE`.
  They used to be returned as garbled text.
- Bodies are decoded with the declared `charset` instead of always as UTF-8.
- `+json` / `+xml` types (RSS, Atom, JSON-LD, ...) are treated as text.
- The server reports its real version instead of a hard-coded `0.1.0`.
- The audit log redacts query-string values and fragments.

### Changed

- **Node 22+ is now required** (Node 20 is end-of-life).
- **Invalid environment variables now stop startup** with a message naming the
  variable, instead of silently falling back to defaults.
  `SAFE_FETCH_ALLOW_LOCAL` accepts `true`/`false`/`1`/`0`.
- **`fetch_url` returns at most 20000 characters per call by default.** Use
  `max_chars` / `start_index` to read more. `start_index` is now documented as a
  character offset, which is how it always behaved.
- Refusal message wording changed (see Security). Anything matching on the old
  text needs updating.

## [0.1.3] - 2026-08-11

### Fixed

- `mcpName` / `server.json` `name`: corrected the GitHub-namespace casing to
  `io.github.Sanoy24/safe-fetch` — the MCP Registry requires an exact
  case-sensitive match to the authenticated GitHub username, and `sanoy24`
  (lowercase) was rejected with a 403.

## [0.1.2] - 2026-08-11

### Added

- `server.json` and `mcpName` (`io.github.sanoy24/safe-fetch`) for submission
  to the official [MCP Registry](https://registry.modelcontextprotocol.io).
  No functional changes.

## [0.1.1] - 2026-08-11

### Fixed

- README: removed a stale "pre-publish, not yet on npm" status note that was
  wrong as soon as 0.1.0 published, and replaced the Mermaid architecture
  diagram (unrendered raw syntax on the npm registry page — npm's README
  renderer doesn't support Mermaid, unlike GitHub) with a plain numbered
  pipeline description that renders correctly everywhere.
- README: added npm version / CI / license / Node engines badges now that the
  repository is public and links resolve.

## [0.1.0] - 2026-08-11

### Added

- `fetch_url` MCP tool: fetches an `http(s)` URL and returns clean markdown
  (or raw text), with `structuredContent` (`status`, `finalUrl`, `contentType`,
  `bytes`, `truncated`) and chunked reading via `start_index`.
- SSRF defense (`src/security/`): allowlist-first, resolve-once-and-pin,
  re-validate-every-redirect-hop. Blocks loopback, RFC-1918, link-local /
  cloud metadata (always, even with `SAFE_FETCH_ALLOW_LOCAL=true`), IPv6
  ULA/link-local, IPv4-mapped IPv6, non-http(s) schemes, and embedded
  userinfo. No third-party IP-classification library — hand-written CIDR/IPv6
  parsing with full regression coverage (see `test/ipGuard.spec.ts`).
- Connection pinning via a custom DNS `lookup` hook on `node:http`/`node:https`,
  specifically to avoid the TOCTOU gap where Node's global `fetch`/undici
  re-resolves DNS at connect time and silently defeats prior IP validation.
- stdio transport (default) and Streamable HTTP transport (`--http` flag or
  `TRANSPORT=http`), stateless per the MCP spec.
- HTTP transport hardening: explicit Host-header allow-list (DNS-rebinding
  protection), Origin validation with CORS support for explicitly allowlisted
  origins, and per-IP rate limiting (`express-rate-limit`, 60 req/min default).
- Untrusted-content framing: every successful `fetch_url` response explicitly
  marks fetched content as data, not instructions (OWASP MCP06:2025 mitigation).
- Structured audit logging to stderr for every fetch outcome, allowed or
  refused (OWASP MCP08:2025 mitigation).
- Full threat-matrix test suite (62 tests) covering every SSRF row, redirect
  re-validation, the "poller" guard-bypass regression, HTTP transport security,
  and content conversion.
- External validation via [agent-audit-kit](https://github.com/sattyamjjain/agent-audit-kit):
  13 findings → 2, zero critical/high remaining. See `SECURITY.md`.

[Unreleased]: https://github.com/Sanoy24/safe-fetch-mcp-server/compare/v0.8.0...HEAD
[0.8.0]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.8.0
[0.7.0]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.7.0
[0.6.1]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.6.1
[0.6.0]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.6.0
[0.5.0]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.5.0
[0.4.1]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.4.1
[0.4.0]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.4.0
[0.3.0]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.3.0
[0.2.0]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.2.0
[0.1.3]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.1.3
[0.1.2]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.1.2
[0.1.1]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.1.1
[0.1.0]: https://github.com/Sanoy24/safe-fetch-mcp-server/releases/tag/v0.1.0
