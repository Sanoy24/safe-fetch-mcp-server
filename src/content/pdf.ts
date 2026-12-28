import { createRequire, registerHooks } from "node:module";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { cleanField, screenMetadata, type Hint, type PageMetadata } from "./extract.js";
import { findQuote, type QuoteMatch } from "./quote.js";
import { hasSmuggledText, INJECTION_LIKE, stripInvisible } from "./sanitize.js";

/**
 * PDF text extraction with pdf.js (threat-model row 36). Off unless SAFE_FETCH_PDF is set,
 * and pdf.js is an optional peer dependency, so nobody carries a PDF parser by default.
 * Runs only in the worker (extractPool.ts), which has a time and a memory limit.
 */
export interface PdfText {
  readonly ok: true;
  readonly markdown: string;
  readonly metadata: PageMetadata;
  readonly hints: Hint[];
  readonly pages: number;
  readonly pagesRead: number;
}
export interface PdfFailure {
  readonly ok: false;
  readonly reason: "password" | "unreadable" | "not-installed";
  readonly detail: string;
}

const MAX_PAGES = 2_000;
const MAX_CHARS = 2_000_000;
const MIN_VISIBLE_SIZE = 1;
const PARAGRAPH_GAP = 1.6;

/** Older majors could run code from a PDF (CVE-2024-4367) or lack options used here. */
const PDFJS_MAJOR = 6;
export const PDFJS_INSTALL_HELP =
  `it needs the package pdfjs-dist ${PDFJS_MAJOR}.x next to this server, for example: ` +
  `npx -y -p pdfjs-dist@${PDFJS_MAJOR} -p safe-fetch-mcp-server safe-fetch-mcp-server`;

/** The installed pdf.js folder, or null if it's missing or the wrong major version. */
export function findPdfjs(): string | null {
  try {
    const require = createRequire(import.meta.url);
    const manifest = require.resolve("pdfjs-dist/package.json");
    const { version } = require(manifest) as { version: string };
    return Number.parseInt(version, 10) === PDFJS_MAJOR ? dirname(manifest) : null;
  } catch {
    return null;
  }
}

type Pdfjs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let loaded: Promise<Pdfjs> | undefined;

async function loadPdfjs(folder: string): Promise<Pdfjs> {
  // pdf.js loads a native canvas library if it finds one. Only drawing needs it, so keep
  // that native code away from hostile files, and give pdf.js empty stand-ins instead.
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith("@napi-rs/")) throw new Error("Not used by this server.");
      return next(specifier, context);
    }
  });
  const globals = globalThis as Record<string, unknown>;
  globals["DOMMatrix"] ??= class {};
  globals["Path2D"] ??= class {};
  const build = (file: string): string =>
    pathToFileURL(join(folder, "legacy", "build", file)).href;
  const pdfjs = (await import(build("pdf.mjs"))) as Pdfjs;
  pdfjs.GlobalWorkerOptions.workerSrc = build("pdf.worker.mjs");
  return pdfjs;
}

/** Lets pdf.js read its own character maps (for Chinese, Japanese and Korean) and nothing else. */
function characterMapReader(folder: string): new () => object {
  return class {
    async fetch({ kind, filename }: { kind: string; filename: string }): Promise<object> {
      if (kind !== "cMapUrl" || !/^[\w-]+\.bcmap$/.test(filename)) {
        throw new Error("Not available.");
      }
      return new Uint8Array(await readFile(join(folder, "cmaps", filename)));
    }
  };
}

interface TextPiece {
  readonly str: string;
  readonly height: number;
  readonly transform: readonly number[];
  readonly hasEOL: boolean;
}

/** Stops a PDF's text acting as markdown: faking page headings, or loading images. */
function escapeMarkdown(text: string): string {
  return text
    .replace(/^([ \t]*)(#|`{3}|~{3})/gm, "$1\\$2")
    .replace(/!\[/g, "!\\[")
    .replace(/\]\(/g, "]\\(")
    .replace(
      /<(?=\/?(?:img|svg|video|audio|iframe|object|embed|link|script|style|input)\b|!--)/gi,
      "\\<"
    );
}

/** Collects one page's text, setting aside text too small to see. (pdf.js drops off-page text.) */
class PageText {
  readonly hidden: string[] = [];
  length = 0;
  private readonly out: string[] = [];
  private lastY: number | undefined;
  private atLineStart = true;

  add(piece: TextPiece): void {
    this.length += piece.str.length + 1;
    const y = piece.transform[5] ?? 0;
    if (piece.str.trim() !== "") {
      if (piece.height < MIN_VISIBLE_SIZE) {
        this.hidden.push(piece.str);
        return;
      }
      if (this.atLineStart && this.lastY !== undefined) {
        // A big gap is a new paragraph; moving up the page is a new column.
        const drop = this.lastY - y;
        if (drop > piece.height * PARAGRAPH_GAP || drop < -piece.height) {
          this.out.push("\n");
        }
      }
      this.lastY = y;
      this.atLineStart = false;
    }
    this.out.push(piece.str);
    if (piece.hasEOL) {
      this.out.push("\n");
      this.atLineStart = true;
    }
  }

  toString(): string {
    const text = this.out.join("").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
    return text
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
}

function describe(err: unknown): string {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
}

/** Reads as many pages as fit in `softMs` and the page and size limits. */
export async function extractPdf(
  data: Uint8Array,
  softMs: number
): Promise<PdfText | PdfFailure> {
  const started = Date.now();
  const folder = findPdfjs();
  if (!folder) return { ok: false, reason: "not-installed", detail: PDFJS_INSTALL_HELP };
  loaded ??= loadPdfjs(folder);
  const pdfjs = await loaded;
  const task = pdfjs.getDocument({
    data,
    verbosity: 0,
    BinaryDataFactory: characterMapReader(folder),
    cMapUrl: "cmaps/",
    cMapPacked: true,
    useWorkerFetch: false,
    useSystemFonts: false,
    useWasm: false,
    disableFontFace: true,
    enableXfa: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false
  });
  try {
    const doc = await task.promise;
    const hints = new Set<Hint>();
    const parts: string[] = [];
    let chars = 0;
    let contentChars = 0;
    let pagesRead = 0;
    const lastPage = Math.min(doc.numPages, MAX_PAGES);
    for (let n = 1; n <= lastPage; n += 1) {
      // Always try the first page, so running out of time never looks like an empty PDF.
      if (n > 1 && (chars >= MAX_CHARS || Date.now() - started >= softMs)) break;
      let text: PageText;
      let complete = true;
      try {
        const page = await doc.getPage(n);
        text = new PageText();
        // Streamed, because one small page can repeat a block of text without end.
        const reader = page.streamTextContent().getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const item of (value as { items: object[] }).items) {
            if ("str" in item) text.add(item as TextPiece);
          }
          if (chars + text.length >= MAX_CHARS) {
            complete = false;
            await reader.cancel(new Error("Text limit reached."));
            break;
          }
        }
        page.cleanup();
      } catch {
        continue; // One damaged page shouldn't lose the rest; pagesRead shows the gap.
      }
      const raw = text.toString();
      if (hasSmuggledText(raw) || INJECTION_LIKE.test(text.hidden.join(" "))) {
        hints.add("suspicious-hidden-content-removed");
      }
      const body = escapeMarkdown(stripInvisible(raw));
      parts.push(body === "" ? `## Page ${n}` : `## Page ${n}\n\n${body}`);
      chars += text.length;
      contentChars += body.length;
      if (complete) pagesRead += 1;
    }
    if (parts.length === 0) {
      return { ok: false, reason: "unreadable", detail: "no page could be read" };
    }
    if (contentChars === 0) hints.add("pdf-has-no-text");
    const info = await documentInfo(doc);
    return {
      ok: true,
      markdown: parts.join("\n\n"),
      metadata: screenMetadata(info, hints),
      hints: [...hints],
      pages: doc.numPages,
      pagesRead
    };
  } catch (err) {
    const password = err instanceof Error && err.name === "PasswordException";
    return {
      ok: false,
      reason: password ? "password" : "unreadable",
      detail: describe(err)
    };
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

async function documentInfo(doc: {
  getMetadata(): Promise<{ info: object }>;
}): Promise<PageMetadata> {
  try {
    const info = (await doc.getMetadata()).info as Record<string, unknown>;
    return {
      title: cleanField(info["Title"]),
      byline: cleanField(info["Author"]),
      lang: cleanField(info["Language"])
    };
  } catch {
    return {};
  }
}

const PAGE_HEADING = /^## Page (\d+)$/m; // the text's own headings are escaped
const LINE_END_HYPHEN = /\p{L}-\n(?=\p{L})/u;
const LINE_END_HYPHENS = /(\p{L})-\n(?=\p{L})/gu;
const EDGE_CHARS = 5_000;

/**
 * Finds a quote in extracted PDF text and links to its page: browsers' PDF viewers
 * understand #page=N. A quote may run onto the next page, or over a hyphenated line end.
 */
export function findPdfQuote(text: string, quote: string): QuoteMatch | null {
  const [, ...split] = text.split(PAGE_HEADING);
  const pages: Array<{ number: string; body: string }> = [];
  for (let i = 0; i + 1 < split.length; i += 2) {
    pages.push({ number: split[i] ?? "", body: (split[i + 1] ?? "").trim() });
  }
  const search = (body: string): QuoteMatch | null =>
    findQuote(body, quote, true) ??
    (LINE_END_HYPHEN.test(body)
      ? (findQuote(body.replace(LINE_END_HYPHENS, "$1"), quote, true) ??
        findQuote(body.replace(LINE_END_HYPHENS, "$1-"), quote, true))
      : null);
  const onPage = (match: QuoteMatch | null, number: string): QuoteMatch | null =>
    match && { passage: match.passage, fragment: `page=${number}` };

  for (const { number, body } of pages) {
    const found = onPage(search(body), number);
    if (found) return found;
  }
  for (const [i, { number, body }] of pages.entries()) {
    const next = pages[i + 1];
    // Only the edges matter: a quote is at most 2,000 characters.
    if (!next) break;
    const edges = `${body.slice(-EDGE_CHARS)}\n${next.body.slice(0, EDGE_CHARS)}`;
    const found = onPage(search(edges), number);
    if (found) return found;
  }
  return null;
}
