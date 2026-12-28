import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { findQuote, readableText } from "../src/content/quote.js";
import { clearPageSnapshots } from "../src/content/pageSnapshots.js";
import {
  runFetchUrl,
  FetchUrlOutput,
  type FetchUrlToolResult
} from "../src/tools/fetchUrl.js";
import type { SafeFetchConfig } from "../src/config.js";

const find = (text: string, quote: string): string | undefined =>
  findQuote(text, quote, true)?.passage;

describe("readableText", () => {
  it("shows markdown as a reader sees it", () => {
    const markdown = [
      "## The **big** title",
      "",
      'Call [`run_it`](https://x.example/a_(b) "t") with snake_case and 2 * 3,',
      "then _stop_ \\[1\\]. [Image: logo]",
      "",
      "-   first item",
      "1.  second item",
      "> quoted",
      "",
      "| a | b |",
      "| --- | --- |",
      "| 1 | 2 |",
      "```js",
      "const x = a_b * c;",
      "```"
    ].join("\n");
    expect(readableText(markdown, true).split("\n")).toEqual([
      "The big title",
      "Call run_it with snake_case and 2 * 3, then stop [1].",
      "first item",
      "second item quoted",
      "a b",
      "1 2",
      "const x = a_b * c;"
    ]);
  });

  it("leaves plain text alone", () => {
    expect(readableText("*args and [x](y) # z", false)).toBe("*args and [x](y) # z");
  });
});

describe("findQuote", () => {
  it("finds a quote across formatting, line breaks, case and typographic characters", () => {
    const page =
      "Intro.\n\nIt\u2019s **never** [too\nlate](/x) \u2014 \u201creally\u201d.";
    expect(find(page, `it's never too late - "really"`)).toContain("too late");
    expect(find(page, "It\u2019s **never** [too late](/x)")).toContain("too late");
  });

  it("rejects changed words, numbers, signs and partial words", () => {
    const page = "The value fell by -5.2% in 2024, says concatenate.";
    expect(find(page, "fell by -5.2% in 2024")).toBeDefined();
    for (const wrong of [
      "fell by 5.2% in 2024",
      "fell by -52% in 2024",
      "rose by -5.2%",
      "-5.2% in 202",
      "cat",
      "...",
      " "
    ]) {
      expect(find(page, wrong), wrong).toBeUndefined();
    }
  });

  it("works in scripts without spaces, and when lowercasing changes the length", () => {
    expect(
      find("\u4eca\u65e5\u306f\u6674\u308c\u3067\u3059", "\u6674\u308c")
    ).toBeDefined();
    expect(find("\u0130\u0130\u0130 target words here", "TARGET words")).toContain(
      "target words"
    );
  });

  it("trims a long page to the passage around the quote", () => {
    const passage = find(
      `${"before ".repeat(500)}needle here ${"after ".repeat(500)}`,
      "needle here"
    );
    expect(passage?.length).toBeLessThan(330);
    expect(passage).toMatch(/^\.\.\..*needle here.*\.\.\.$/);
  });

  it("encodes the fragment so page text can't add to the link", () => {
    const match = findQuote(
      'A well-known, "odd" & <b> \\[x\\](y) one',
      'well-known, "odd" & <b> [x](y)',
      true
    );
    expect(match?.fragment).toBe(
      ":~:text=well%2Dknown%2C%20%22odd%22%20%26%20%3Cb%3E%20%5Bx%5D(y)"
    );
  });

  it("uses a range for quotes that cross blocks, extended until it's unambiguous", () => {
    const page =
      "one two three four five\n\none two three four six\n\nend words are right here";
    const match = findQuote(
      page,
      "one two three four six end words are right here",
      true
    );
    expect(match?.fragment).toBe(
      ":~:text=one%20two%20three%20four%20six,words%20are%20right%20here"
    );
  });

  it("stays fast on hostile text", () => {
    for (const piece of [
      "[",
      "](",
      "`",
      "\\",
      "*a",
      "_ ",
      "](a(",
      "![",
      " ",
      "a|",
      "|",
      "> ",
      "[Image: ",
      "ab "
    ]) {
      const text = piece.repeat(Math.ceil(2_000_000 / piece.length));
      const started = Date.now();
      findQuote(text, "ab ab ab ab zz", true);
      expect(Date.now() - started, piece).toBeLessThan(1_500);
    }
    const started = Date.now();
    findQuote("a".repeat(2_000_000), "a".repeat(2_000), true);
    expect(Date.now() - started).toBeLessThan(1_500);
  });
});

describe("fetch_url with quote", () => {
  let server: http.Server | undefined;
  let requests = 0;
  const cfg: SafeFetchConfig = {
    allowLocal: true,
    allowlist: [],
    maxBytes: 5_000_000,
    timeoutMs: 5_000,
    maxRedirects: 5,
    snapshotTtlMs: 60_000
  };

  beforeEach(() => {
    clearPageSnapshots();
    requests = 0;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve());
    server = undefined;
  });

  async function serve(): Promise<string> {
    server = http.createServer((_req, res) => {
      requests += 1;
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        `<html><body><nav>Menu words only here</nav><article><h1>Title</h1><p>${"Filler text. ".repeat(60)}</p>` +
          `<p>The <b>real</b> quote is here.</p><p style="display:none">A secret fake quote.</p></article></body></html>`
      );
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/p?a=1`;
  }

  const check = async (url: string, quote: string): Promise<FetchUrlToolResult> => {
    const result = await runFetchUrl({ url, quote }, cfg);
    expect(FetchUrlOutput.strict().safeParse(result.structuredContent).success).toBe(
      true
    );
    return result;
  };

  it("confirms a real quote with a passage and a link, downloading the page once", async () => {
    const url = await serve();
    const result = await check(`${url}#old`, "the real quote is here.");
    expect(result.structuredContent).toMatchObject({
      selection: "quote",
      quoteFound: true,
      quoteLink: `${url}#:~:text=The%20real%20quote%20is%20here.`
    });
    expect(result.structuredContent?.text).toContain("The real quote is here.");

    const menu = await check(`${url}#old`, "Menu words only here");
    expect(menu.structuredContent?.quoteFound).toBe(true);
    expect(requests).toBe(1);
  });

  it("says a missing or hidden quote isn't there, without an error", async () => {
    const url = await serve();
    for (const quote of ["The real quote was here.", "A secret fake quote."]) {
      const result = await check(url, quote);
      expect(result.isError).toBeUndefined();
      expect(result.structuredContent?.quoteFound).toBe(false);
      expect(result.structuredContent?.quoteLink).toBeUndefined();
      expect(result.content[0]?.text).toContain("[Quote not found on this page.");
      expect(result.content[0]?.text).not.toContain(quote);
    }
  });

  it("says when only part of the page was checked", async () => {
    const url = await serve();
    const result = await runFetchUrl({ url, quote: "real quote", max_bytes: 200 }, cfg);
    expect(result.structuredContent).toMatchObject({
      quoteFound: false,
      truncated: true
    });
    expect(result.content[0]?.text).toContain("part of the page that was downloaded");
  });

  it("searches off the main thread, within the time limit", async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/markdown" });
      res.end("|\n".repeat(2_400_000));
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    let longestGap = 0;
    let last = Date.now();
    const timer = setInterval(() => {
      longestGap = Math.max(longestGap, Date.now() - last);
      last = Date.now();
    }, 10);
    const result = await runFetchUrl({ url, quote: "not there" }, cfg);
    clearInterval(timer);
    // Finished or stopped at the limit, depending on the machine; never blocking either way.
    const code = result.structuredContent?.error?.code;
    expect([undefined, "PROCESSING_LIMIT"]).toContain(code);
    expect(longestGap).toBeLessThan(1_500);
  });

  it("can't be combined with raw or another selector", async () => {
    for (const extra of [{ format: "raw" }, { outline: true }, { section: "x" }]) {
      const result = await runFetchUrl(
        { url: "http://127.0.0.1:1/", quote: "x", ...extra },
        cfg
      );
      expect(result.structuredContent?.error?.code).toBe("INVALID_INPUT");
    }
  });
});
