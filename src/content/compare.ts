import { readableText } from "./quote.js";
import { INJECTION_LIKE } from "./sanitize.js";

/**
 * Compares the markdown a site sent to this server with the HTML it sends to browsers, to
 * catch a page that tells agents something people don't see. Only looks for text missing
 * from the HTML: menus and footers missing from the markdown are normal.
 */
export interface Comparison {
  /** Text that is only in the markdown, most telling first. Page-controlled, so untrusted. */
  readonly passages: readonly string[];
  /** Words in every run long enough to count, including any not listed. */
  readonly extraWords: number;
  /** Some of the text only in the markdown reads like instructions to an AI. */
  readonly suspicious: boolean;
}

/** Fewer words than this in a row are formatting noise far more often than a message. */
const MIN_PASSAGE_WORDS = 8;
const MAX_PASSAGES = 5;
const MAX_PASSAGE_CHARS = 300;
const INJECTION_LIKE_GLOBAL = new RegExp(INJECTION_LIKE.source, "gi");

// Scripts written without spaces are compared character by character.
const TOKEN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]|[\p{L}\p{N}]+?(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]|[^\p{L}\p{N}]|$)/gu;

/** Exact ids for runs of three words, without keeping a string for each run. */
class Phrases {
  private readonly words = new Map<string, number>();
  private readonly pairs = new Map<number, number>();
  private readonly triples = new Set<number>();

  constructor(text: string) {
    let before = -1;
    let pair = -1;
    for (const [word] of text.matchAll(TOKEN)) {
      const key = word.toLowerCase();
      let id = this.words.get(key);
      if (id === undefined) this.words.set(key, (id = this.words.size));
      if (pair !== -1) this.triples.add(pair * 2 ** 26 + id);
      if (before !== -1) {
        const pairKey = before * 2 ** 26 + id;
        const known = this.pairs.get(pairKey);
        pair = known ?? this.pairs.size;
        if (known === undefined) this.pairs.set(pairKey, pair);
      }
      before = id;
    }
  }

  wordId(word: string): number {
    return this.words.get(word.toLowerCase()) ?? -1;
  }

  has(a: number, b: number, c: number): boolean {
    if (a < 0 || b < 0 || c < 0) return false;
    const pair = this.pairs.get(a * 2 ** 26 + b);
    return pair !== undefined && this.triples.has(pair * 2 ** 26 + c);
  }
}

/** At most MAX_PASSAGE_CHARS of text[start, end), including `focus` if that is inside. */
function excerpt(text: string, start: number, end: number, focus: number): string {
  if (end - start <= MAX_PASSAGE_CHARS) return text.slice(start, end);
  const from = Math.max(start, Math.min(focus - 50, end - MAX_PASSAGE_CHARS));
  const to = Math.min(end, from + MAX_PASSAGE_CHARS);
  const cut = text.slice(from, to).replace(/\p{Surrogate}/gu, "");
  return `${from > start ? "..." : ""}${cut}${to < end ? "..." : ""}`;
}

/** Text in `markdown` that `html` (already converted to markdown) doesn't have. */
export function compareWithHtml(markdown: string, html: string): Comparison {
  const text = readableText(markdown, true);
  const phrases = new Phrases(readableText(html, true));
  const starts: number[] = [];
  const ends: number[] = [];
  const ids: number[] = [];
  for (const match of text.matchAll(TOKEN)) {
    starts.push(match.index);
    ends.push(match.index + match[0].length);
    ids.push(phrases.wordId(match[0]));
  }

  // A word counts as shared when it is part of any three-word run the HTML also has.
  const shared = new Uint8Array(ids.length);
  for (let i = 0; i + 2 < ids.length; i += 1) {
    if (phrases.has(ids[i] as number, ids[i + 1] as number, ids[i + 2] as number)) {
      shared.fill(1, i, i + 3);
    }
  }

  const passages: string[] = [];
  const taken = new Uint8Array(ids.length);
  const add = (from: number, to: number, focus: number): void => {
    taken.fill(1, from, to);
    if (passages.length < MAX_PASSAGES) {
      passages.push(excerpt(text, starts[from] ?? 0, ends[to - 1] ?? 0, focus));
    }
  };

  // Text that reads like orders to an AI goes first, however short it is.
  let suspicious = false;
  let word = 0;
  for (const match of text.matchAll(INJECTION_LIKE_GLOBAL)) {
    const matchEnd = match.index + match[0].length;
    while (word < ids.length && (ends[word] ?? 0) <= match.index) word += 1;
    let from = word;
    let to = from;
    let extra = 0;
    for (; to < ids.length && (starts[to] ?? 0) < matchEnd; to += 1) {
      if (!shared[to]) extra += 1;
    }
    if (extra * 2 <= to - from) continue;
    suspicious = true;
    if (taken[from]) continue;
    while (from > 0 && !shared[from - 1] && !taken[from - 1]) from -= 1;
    while (to < ids.length && !shared[to]) to += 1;
    add(from, to, match.index);
  }

  const runs: Array<{ from: number; to: number }> = [];
  let extraWords = 0;
  for (let from = 0; from < ids.length; from += 1) {
    if (shared[from]) continue;
    let to = from;
    while (to < ids.length && !shared[to]) to += 1;
    if (to - from >= MIN_PASSAGE_WORDS) {
      extraWords += to - from;
      if (!taken[from]) runs.push({ from, to });
    }
    from = to;
  }
  runs.sort((a, b) => b.to - b.from - (a.to - a.from));
  for (const { from, to } of runs) add(from, to, 0);
  return { passages, extraWords, suspicious };
}
