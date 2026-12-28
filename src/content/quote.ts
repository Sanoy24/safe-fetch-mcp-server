/**
 * Checks that a quote is really on a page, and builds a link that opens the page at it
 * (a text fragment: https://wicg.github.io/scroll-to-text-fragment/). Works on text already
 * fetched and cleaned, so text hidden from human readers can't confirm a quote.
 */
export interface QuoteMatch {
  /** The quote as the page has it, with some text either side. */
  readonly passage: string;
  /** The `:~:text=...` part of a link, fully percent-encoded. */
  readonly fragment: string;
}

const CONTEXT_CHARS = 150;
const MAX_EXACT_FRAGMENT_CHARS = 300;
const MAX_SNIPPET_CHARS = 120;
const MIN_SNIPPET_WORDS = 4;

const FENCE = /^ {0,3}(?:`{3,}|~{3,})/;
const RULE_OR_UNDERLINE = /^ {0,3}(?:=+|-+|\*(?: ?\*)+|[|: -]*-{3}[|: -]*)[ \t]*$/;
const BLOCK_MARKER = /^\s*(?:#{1,6}|[-*+]|\d{1,9}[.)])\s+/;
const QUOTE_MARKER = /^(?:\s*>)+/;
// In order: code span, image, our image placeholder, end of a link, escape, emphasis, "[", "]".
const INLINE =
  /`([^`]*)`|!\[[^[\]]{0,500}\]\([^)]{0,4000}\)|\[Image: [^[\]]{0,300}\]|(\]\((?:<[^<>]{0,4000}>|(?:\\.|[^()\s\\]|\([^()\s]{0,500}\)){0,4000})(?:\s"[^"]{0,1000}")?\))|\\([!-/:-@[-`{-~])|([*_]+)|([[\]])/g;
const WORD = /[\p{L}\p{N}]/u;
// Scripts written without spaces, where "word boundary" doesn't mean anything here.
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** One line of markdown as a reader sees it. */
function renderInline(line: string): string {
  const out: string[] = [];
  const openBrackets: number[] = [];
  let last = 0;
  for (const match of line.matchAll(INLINE)) {
    const [whole, code, linkEnd, escaped, emphasis, bracket] = match;
    out.push(line.slice(last, match.index));
    last = match.index + whole.length;
    if (code !== undefined) out.push(code);
    else if (linkEnd !== undefined) {
      const open = openBrackets.pop();
      if (open !== undefined) out[open] = "";
    } else if (escaped !== undefined) out.push(escaped);
    else if (emphasis !== undefined) {
      const before = line[match.index - 1] ?? " ";
      const after = line[last] ?? " ";
      const literal =
        (/\s/.test(before) && /\s/.test(after)) ||
        (emphasis.startsWith("_") && WORD.test(before) && WORD.test(after));
      if (literal) out.push(emphasis);
    } else if (bracket !== undefined) {
      if (bracket === "[") openBrackets.push(out.length);
      else openBrackets.pop();
      out.push(bracket);
    }
  }
  out.push(line.slice(last));
  return out.join("");
}

/** Runs of whitespace become one space, or one newline if they hold a line break. */
const collapse = (text: string): string =>
  text.replace(/\s+/g, (run) => (run.includes("\n") ? "\n" : " ")).trim();

/** The text a reader sees, with "\n" only between blocks. */
export function readableText(text: string, isMarkdown: boolean): string {
  if (!isMarkdown) return collapse(text);
  const parts: string[] = [];
  // Joined before rendering, because a link or emphasis can run over a line break.
  let paragraph: string[] = [];
  const endBlock = (): void => {
    if (paragraph.length > 0) parts.push(renderInline(paragraph.join(" ")));
    parts.push("\n");
    paragraph = [];
  };
  let inFence = false;
  for (const line of text.split(/\r?\n/)) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      endBlock();
    } else if (inFence) {
      parts.push(line, " ");
    } else if (line.trim() === "" || RULE_OR_UNDERLINE.test(line)) {
      endBlock();
    } else {
      const unquoted = line.replace(QUOTE_MARKER, "");
      const isRow = /^\s*\|/.test(unquoted);
      if (isRow || BLOCK_MARKER.test(unquoted)) endBlock();
      paragraph.push(
        isRow ? unquoted.replace(/(?<!\\)\|/g, " ") : unquoted.replace(BLOCK_MARKER, "")
      );
      if (isRow || /^\s*#/.test(unquoted)) endBlock();
    }
  }
  endBlock();
  return collapse(parts.join(""));
}

/** For comparing: ignores case and quote or dash styles. Never changes the length. */
function fold(text: string): string {
  const lower = text.toLowerCase();
  const sameLength =
    lower.length === text.length
      ? lower
      : Array.from(text, (c) => {
          const l = c.toLowerCase();
          return l.length === c.length ? l : c;
        }).join("");
  return sameLength
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\n/g, " ");
}

function splitsWord(before: string | undefined, after: string | undefined): boolean {
  return (
    before !== undefined &&
    after !== undefined &&
    WORD.test(before) &&
    WORD.test(after) &&
    !UNSPACED.test(before) &&
    !UNSPACED.test(after)
  );
}

// Repetitive text can match a long quote at every position; this bounds the retries.
const MAX_MATCH_ATTEMPTS = 50_000;

/** First match on whole words, so "cat" isn't confirmed by "concatenate". */
function findWhole(haystack: string, needle: string, from = 0): number {
  let at = haystack.indexOf(needle, from);
  for (let tries = 0; at !== -1 && tries < MAX_MATCH_ATTEMPTS; tries += 1) {
    const end = at + needle.length;
    if (
      !splitsWord(haystack[at - 1], haystack[at]) &&
      !splitsWord(haystack[end - 1], haystack[end])
    ) {
      return at;
    }
    at = haystack.indexOf(needle, at + 1);
  }
  return -1;
}

function encodeFragment(text: string): string {
  // "-" has a meaning in text fragments. A lone surrogate would make encoding throw.
  return encodeURIComponent(text.replace(/\p{Surrogate}/gu, "")).replace(/-/g, "%2D");
}

/** The shortest run of words from one end of `part` that `isUnique` accepts, within limits. */
function snippet(
  part: string,
  fromEnd: boolean,
  isUnique: (text: string) => boolean
): string {
  const words = part.split(" ");
  let best = "";
  for (let count = Math.min(MIN_SNIPPET_WORDS, words.length); ; count += 1) {
    const text = (fromEnd ? words.slice(-count) : words.slice(0, count)).join(" ");
    if (text.length > MAX_SNIPPET_CHARS && best !== "") return best;
    best = text;
    if (count >= words.length || isUnique(text)) return best;
  }
}

function buildFragment(page: string, folded: string, start: number, end: number): string {
  const matched = page.slice(start, end);
  // Browsers only match an exact text inside one block; anything longer needs a range.
  if (!matched.includes("\n") && matched.length <= MAX_EXACT_FRAGMENT_CHARS) {
    return `:~:text=${encodeFragment(matched)}`;
  }
  const blocks = matched.split("\n");
  const first = snippet(
    blocks[0] ?? "",
    false,
    (text) => findWhole(folded, fold(text)) === start
  );
  const last = snippet(blocks.at(-1) ?? "", true, (text) => {
    const at = findWhole(folded, fold(text), start + first.length);
    return at + text.length === end;
  });
  return `:~:text=${encodeFragment(first)},${encodeFragment(last)}`;
}

/** Finds a quote, or returns null. Punctuation and wording must match. */
export function findQuote(
  text: string,
  quote: string,
  isMarkdown: boolean
): QuoteMatch | null {
  const page = readableText(text, isMarkdown);
  const folded = fold(page);
  // Agents quote what they saw, which may be markdown source or the text as rendered.
  const wanted = [collapse(quote), readableText(quote, true)].filter((q) => WORD.test(q));
  for (const candidate of wanted) {
    const needle = fold(candidate);
    const start = findWhole(folded, needle);
    if (start === -1) continue;
    const end = start + needle.length;
    const from = Math.max(0, start - CONTEXT_CHARS);
    const to = Math.min(page.length, end + CONTEXT_CHARS);
    const passage =
      (from > 0 ? "..." : "") + page.slice(from, to) + (to < page.length ? "..." : "");
    return { passage, fragment: buildFragment(page, folded, start, end) };
  }
  return null;
}
