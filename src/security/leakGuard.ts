import { isIP } from "node:net";

/**
 * Leak guard (threat-model row 34). A hostile page can steer an agent into spelling out
 * private data in the URLs it requests. Two checks:
 *   - findSecretKinds: the URL contains something shaped like a known secret. Warns, or
 *     refuses the request with SAFE_FETCH_SECRETS_IN_URL=block;
 *   - LeakTracker: roughly how many bits one site has learned from the agent's choices.
 *     Only ever warns, because its totals overlap with ordinary reading.
 * Neither proves that a request is safe: slow, sharded or re-encoded leaks can still pass.
 */

// Shapes with a distinctive prefix only, so ordinary ids and hashes don't match.
const SECRET_SHAPES: ReadonlyArray<readonly [kind: string, shape: RegExp]> = [
  ["aws-access-key", /(?:AKIA|ASIA)[A-Z0-9]{16}/],
  ["github-token", /gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22}/],
  ["gitlab-token", /glpat-[\w-]{20}/],
  ["slack-token", /xox[abeoprs]-[\w-]{10}/],
  ["stripe-key", /[rs]k_live_[A-Za-z0-9]{16}/],
  ["ai-api-key", /sk-(?:ant|proj|svcacct|admin)-[\w-]{20}|sk-[A-Za-z0-9]{48}/],
  ["google-api-key", /AIza[\w-]{35}/],
  ["npm-token", /npm_[A-Za-z0-9]{36}/],
  ["private-key", /-----BEGIN [A-Z ]{0,20}PRIVATE KEY/]
];

const MAX_DECODE_DEPTH = 3;
const MAX_DECODED_TEXTS = 64;
const MAX_DECODED_CHARS = 4_000_000;

function percentDecode(text: string): string {
  return text.replace(/%([0-9a-f]{2})/gi, (_m, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16))
  );
}

/** Other ways to read the same text: percent-decoded, and any base64 or hex runs in it. */
function* decodings(text: string): Generator<string> {
  const unescaped = percentDecode(text);
  if (unescaped !== text) yield unescaped;
  for (const [run] of text.matchAll(/[0-9a-f]{32,}/gi)) {
    yield Buffer.from(run, "hex").toString("latin1");
  }
  for (const [run] of text.matchAll(/[A-Za-z0-9+/_-]{24,}/g)) {
    // Text glued to the front shifts the base64 grouping, so try each alignment.
    for (let offset = 0; offset < 4; offset += 1) {
      yield Buffer.from(run.slice(offset), "base64").toString("latin1");
    }
  }
}

/** The kinds of known secret found in a URL, including encoded ones. Never their values. */
export function findSecretKinds(rawUrl: string): string[] {
  const kinds = new Set<string>();
  let texts = [rawUrl];
  let count = 0;
  let chars = 0;
  for (let depth = 0; depth <= MAX_DECODE_DEPTH; depth += 1) {
    const next: string[] = [];
    for (const text of texts) {
      for (const [kind, shape] of SECRET_SHAPES) if (shape.test(text)) kinds.add(kind);
      if (depth === MAX_DECODE_DEPTH) continue;
      for (const decoded of decodings(text)) {
        count += 1;
        chars += decoded.length;
        if (count > MAX_DECODED_TEXTS || chars > MAX_DECODED_CHARS) break;
        next.push(decoded);
      }
    }
    texts = next;
  }
  return [...kinds];
}

const COUNTRY_SECOND_LEVEL = new Set("ac co com edu go gov ne net or org".split(" "));

/**
 * The registrable domain, so rotating subdomains doesn't reset the count. An approximation
 * without a public suffix list: sites on a shared suffix such as github.io count as one.
 */
export function siteOf(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[") || isIP(host) !== 0) return host;
  const labels = host.split(".");
  const [second = "", top = ""] = labels.slice(-2);
  const size = top.length === 2 && COUNTRY_SECOND_LEVEL.has(second) ? 3 : 2;
  return labels.slice(-size).join(".");
}

const MAX_LINKS_PER_PAGE = 3_000;
// Runs on the main thread, so a page of junk links must not buy unlimited URL parsing.
const MAX_LINK_ATTEMPTS = 10_000;
const MAX_LINK_SCAN_CHARS = 2_000_000;
const LINK_PATTERNS = [
  /\]\(<([^<>\n]{1,4000})>/g,
  /\]\(((?:\\.|[^()\s\\<]|\([^()\s]{0,500}\)){1,4000})/g,
  /\bhref\s{0,5}=\s{0,5}["']([^"'<>\s]{1,4000})/gi,
  /(https?:\/\/[^\s<>"'`()[\]{}\\]{1,4000})/gi
];

/** What a request to this URL sends: everything but the fragment. */
function requestKey(raw: string, base?: string): string | undefined {
  try {
    const url = new URL(raw, base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    url.hash = "";
    return url.toString();
  } catch {
    return undefined;
  }
}

/** Every link in a converted page or raw text, resolved against the page's URL. */
export function extractLinks(text: string, baseUrl: string): Set<string> {
  const links = new Set<string>();
  const scanned = text.slice(0, MAX_LINK_SCAN_CHARS);
  let attempts = 0;
  for (const pattern of LINK_PATTERNS) {
    for (const match of scanned.matchAll(pattern)) {
      attempts += 1;
      if (links.size >= MAX_LINKS_PER_PAGE || attempts > MAX_LINK_ATTEMPTS) return links;
      const target = (match[1] ?? "")
        .replace(/\\([^A-Za-z0-9])/g, "$1")
        .replace(/&amp;/g, "&")
        .replace(/[.,;:!?*]+$/, "");
      const key = requestKey(target, baseUrl);
      if (key !== undefined) links.add(key);
    }
  }
  return links;
}

/** Upper estimate of the bits in text the agent wrote itself, from the characters used. */
function textBits(text: string): number {
  let bits = 0;
  for (const token of text.match(/[A-Za-z0-9]+|[^A-Za-z0-9]/g) ?? []) {
    const alphabet =
      (/[a-z]/.test(token) ? 26 : 0) +
      (/[A-Z]/.test(token) ? 26 : 0) +
      (/[0-9]/.test(token) ? 10 : 0);
    bits += alphabet === 0 ? 1 : token.length * Math.log2(alphabet);
  }
  return bits;
}

/** The longer of `shared` and the length of the prefix `key` has in common with `other`. */
function longestShared(key: string, other: string, shared: number): number {
  if (!other.startsWith(key.slice(0, shared + 1))) return shared;
  let i = shared;
  while (i < key.length && key[i] === other[i]) i += 1;
  return i;
}

/** The part of a URL its site can read a message from. The site's own name isn't one. */
function chosenText(url: URL, site: string): string {
  const sub = url.hostname.replace(/\.$/, "").slice(0, -site.length).replace(/\.$/, "");
  const path = `${url.pathname}${url.search}`.slice(1);
  return `${sub === "www" ? "" : sub}${path}`;
}

/**
 * Bits one site may learn from link choices before its results carry a warning. Measured on
 * real sites, following links costs 1 to 10 bits a click, so this is roughly 12 to 25 clicks.
 * Lower values warn about ordinary reading; a short word spelled out still fits under it.
 */
export const LEAK_WARN_BITS = 100;
const MAX_PAGES = 30;
const MAX_SITES = 1_000;

interface SeenPage {
  readonly url: string;
  readonly links: ReadonlySet<string>;
}

interface SiteTotals {
  readonly linkBits: number;
  readonly typedBits: number;
}

/** Totals are for the whole site and include this request. */
export interface LeakCharge extends SiteTotals {
  readonly site: string;
  readonly bits: number;
  readonly exceeded: boolean;
}

/**
 * Adds up what each site could have learned from the URLs an agent chose. One per client
 * connection: sharing it would let one client see traces of what another had visited.
 */
export class LeakTracker {
  /** Most recent first. */
  private pages: SeenPage[] = [];
  private readonly sites = new Map<string, SiteTotals>();

  /** True if a page already offered exactly this URL, so requesting it reveals no new text. */
  wasOffered(rawUrl: string): boolean {
    const key = requestKey(rawUrl);
    return key !== undefined && this.pages.some((page) => page.links.has(key));
  }

  recordPage(requestedUrl: string, finalUrl: string, text: string): void {
    const url = requestKey(requestedUrl);
    if (url === undefined) return;
    const links = extractLinks(text, finalUrl);
    this.pages = [{ url, links }, ...this.pages.filter((page) => page.url !== url)].slice(
      0,
      MAX_PAGES
    );
  }

  /** Call once per request, before anything about the URL leaves this machine. */
  charge(rawUrl: string): LeakCharge {
    const key = requestKey(rawUrl);
    if (key === undefined) {
      return { site: "", bits: 0, linkBits: 0, typedBits: 0, exceeded: false };
    }
    const url = new URL(key);
    const site = siteOf(url.hostname);
    const offered = this.linkChoiceBits(key);
    const bits = offered ?? this.typedBits(url, key, site);
    const before = this.sites.get(site) ?? { linkBits: 0, typedBits: 0 };
    const totals: SiteTotals = {
      linkBits: before.linkBits + (offered ?? 0),
      typedBits: before.typedBits + (offered === undefined ? bits : 0)
    };
    this.sites.delete(site);
    this.sites.set(site, totals);
    for (const oldest of this.sites.keys()) {
      if (this.sites.size <= MAX_SITES) break;
      this.sites.delete(oldest);
    }
    return { site, bits, ...totals, exceeded: totals.linkBits > LEAK_WARN_BITS };
  }

  /** Bits revealed by choosing a URL already seen, or undefined if no page offered it. */
  private linkChoiceBits(key: string): number | undefined {
    // Choosing one of N links on the page just read takes log2(N) bits, plus one option
    // for not choosing any. An older page costs extra, for choosing the page.
    let best = Number.POSITIVE_INFINITY;
    this.pages.forEach((page, index) => {
      if (page.url === key) best = Math.min(best, Math.log2(index + 2));
      if (page.links.has(key)) {
        best = Math.min(best, Math.log2(page.links.size + 1) + Math.log2(index + 1));
      }
    });
    return Number.isFinite(best) ? best : undefined;
  }

  /**
   * Bits in a URL no page offered, counting only what no known URL already contains. Logged
   * but never a warning: a URL typed from memory measures 34 to 133 bits, as much as a leak.
   */
  private typedBits(url: URL, key: string, site: string): number {
    const whole = textBits(chosenText(url, site));
    let shared = 0;
    let known = 0;
    for (const page of this.pages) {
      for (const candidate of [page.url, ...page.links]) {
        known += 1;
        shared = longestShared(key, candidate, shared);
      }
    }
    const sharesHost = shared >= url.origin.length + 1;
    return sharesHost
      ? Math.min(whole, textBits(key.slice(shared)) + Math.log2(known + 1))
      : whole;
  }
}
