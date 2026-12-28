import { parentPort } from "node:worker_threads";
import { extractContent, type ExtractMode } from "./extract.js";
import { compareWithHtml } from "./compare.js";
import { findQuote } from "./quote.js";
import type { ImageMode } from "./sanitize.js";

/**
 * Worker-thread entry for page processing. Conversion runs on attacker-controlled input
 * and can take arbitrarily long, so it must be killable: see extractPool.ts.
 * Pure CPU work on bytes already fetched; this thread never touches the network.
 */
export interface ExtractJob {
  readonly body: Uint8Array;
  readonly contentType: string;
  readonly mode: ExtractMode;
  readonly baseUrl?: string;
  readonly images?: ImageMode;
}

/** Looks for a quote in a page already converted. Also slow on hostile text. */
export interface QuoteJob {
  readonly pageText: string;
  readonly quote: string;
  readonly isMarkdown: boolean;
}

/** Looks for text a page's markdown has and its HTML doesn't. */
export interface CompareJob {
  readonly pageText: string;
  readonly htmlText: string;
}

export type WorkerJob = ExtractJob | QuoteJob | CompareJob;

parentPort?.on("message", (job: WorkerJob) => {
  if ("htmlText" in job) {
    parentPort?.postMessage(compareWithHtml(job.pageText, job.htmlText));
    return;
  }
  if ("quote" in job) {
    parentPort?.postMessage(findQuote(job.pageText, job.quote, job.isMarkdown));
    return;
  }
  const body = Buffer.from(job.body.buffer, job.body.byteOffset, job.body.byteLength);
  parentPort?.postMessage(
    extractContent(body, job.contentType, job.mode, job.baseUrl, job.images)
  );
});

// Loading the parsers takes most of a second, and that shouldn't use up a page's budget.
parentPort?.postMessage("ready");
