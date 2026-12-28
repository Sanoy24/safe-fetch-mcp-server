import { Worker } from "node:worker_threads";
import { GuardError } from "../security/errors.js";
import type { ExtractedContent } from "./extract.js";
import type { Comparison } from "./compare.js";
import type {
  CompareJob,
  ExtractJob,
  PdfJob,
  QuoteJob,
  WorkerJob
} from "./extractWorker.js";
import type { PdfFailure, PdfText } from "./pdf.js";
import type { QuoteMatch } from "./quote.js";

/**
 * Runs page processing in a small pool of worker threads with a hard time limit
 * (threat-model row 26). A hostile page can't block the server: the event loop stays
 * free, and a job over budget has its thread terminated. The pool size also caps how
 * much CPU concurrent fetches can use for parsing.
 */
const MAX_WORKERS = 4;
const WORKER_MEMORY_MB = 512;
// Buffers a PDF may use on top of the file itself. Real ones measured stay far below this.
const PDF_BUFFER_MB = 256;
const MEMORY_CHECK_MS = 100;
const MAX_QUEUE_WAIT_MS = 30_000;
// Queued jobs hold their whole fetched body in memory, so the queue is bounded too.
const MAX_QUEUED_JOBS = 32;

interface PendingJob {
  readonly input: WorkerJob;
  readonly budgetMs: number;
  readonly resolve: (value: unknown) => void;
  readonly reject: (err: Error) => void;
  queueTimer?: NodeJS.Timeout;
}

const idle: Worker[] = [];
const queue: PendingJob[] = [];
let workerCount = 0;
let busyCount = 0;

// Workers need compiled JavaScript. Under vitest this module runs from src/, so it uses
// dist/ (npm test builds first).
function workerUrl(): URL {
  return import.meta.url.endsWith(".ts")
    ? new URL("../../dist/content/extractWorker.js", import.meta.url)
    : new URL("./extractWorker.js", import.meta.url);
}

function limitError(cause: string): GuardError {
  return new GuardError(
    "PROCESSING_LIMIT",
    "Refused: the page is too large or complex to convert within the limits. Try format: 'raw' or a lower max_bytes.",
    { cause }
  );
}

function discard(worker: Worker): void {
  workerCount -= 1;
  void worker.terminate();
}

function startWorker(): void {
  const worker = new Worker(workerUrl(), {
    resourceLimits: { maxOldGenerationSizeMb: WORKER_MEMORY_MB }
  });
  worker.unref(); // an idle worker must never keep the process alive
  workerCount += 1;

  const onStartupError = (err: Error): void => {
    worker.off("message", onReady);
    discard(worker);
    // A worker that can't start won't start on retry, so don't leave jobs waiting.
    for (const job of queue.splice(0)) {
      clearTimeout(job.queueTimer);
      job.reject(limitError(`worker failed to start: ${err.message}`));
    }
  };
  const onReady = (): void => {
    worker.off("error", onStartupError);
    idle.push(worker);
    pump();
  };
  worker.once("message", onReady);
  worker.once("error", onStartupError);
}

function pump(): void {
  while (queue.length > 0 && idle.length > 0) {
    run(idle.pop() as Worker, queue.shift() as PendingJob);
  }
  // Start workers for jobs that no already-starting worker will take.
  const starting = workerCount - idle.length - busyCount;
  for (let i = starting; i < queue.length && workerCount < MAX_WORKERS; i += 1) {
    startWorker();
  }
}

function run(worker: Worker, job: PendingJob): void {
  clearTimeout(job.queueTimer);
  busyCount += 1;
  // Remove only our own handlers: removeAllListeners() also strips the Worker's internal
  // ones, and a reused worker then never delivers another message.
  let running = true;
  const detach = (): void => {
    running = false;
    busyCount -= 1;
    clearTimeout(timer);
    clearInterval(memoryCheck);
    worker.off("message", onMessage);
    worker.off("error", onError);
  };
  const onMessage = (result: unknown): void => {
    detach();
    idle.push(worker);
    job.resolve(result);
    pump();
  };
  const onError = (err: Error): void => {
    detach();
    discard(worker);
    job.reject(limitError(`worker failed: ${err.message}`));
    pump();
  };
  const kill = (cause: string): void => {
    detach();
    discard(worker);
    job.reject(limitError(cause));
    pump();
  };
  const timer = setTimeout(
    () => kill(`processing exceeded ${job.budgetMs}ms`),
    job.budgetMs
  );
  // resourceLimits doesn't count buffers, where pdf.js puts decompressed data: a 3 KB PDF
  // can fill gigabytes. This works while the thread is busy.
  const maxBufferBytes =
    PDF_BUFFER_MB * 1_000_000 + ("pdf" in job.input ? 4 * job.input.pdf.byteLength : 0);
  const memoryCheck =
    "pdf" in job.input
      ? setInterval(() => {
          worker.getHeapStatistics().then(
            ({ external_memory: bytes }) => {
              if (running && bytes > maxBufferBytes) {
                kill(`processing used over ${PDF_BUFFER_MB} MB of buffers`);
              }
            },
            () => undefined // the thread has already ended
          );
        }, MEMORY_CHECK_MS)
      : undefined;
  worker.on("message", onMessage);
  worker.on("error", onError);
  worker.postMessage(job.input);
}

/**
 * Runs one job off the main thread. budgetMs is the time for this page once a
 * ready worker has it; waiting for a free worker is capped separately.
 */
function runInWorker(input: WorkerJob, budgetMs: number): Promise<unknown> {
  if (queue.length >= MAX_QUEUED_JOBS) {
    return Promise.reject(
      new GuardError(
        "PROCESSING_LIMIT",
        "Refused: the server is busy converting other pages. Try again shortly."
      )
    );
  }
  return new Promise((resolve, reject) => {
    const job: PendingJob = { input, budgetMs, resolve, reject };
    job.queueTimer = setTimeout(() => {
      queue.splice(queue.indexOf(job), 1);
      reject(limitError(`no worker became free within ${MAX_QUEUE_WAIT_MS}ms`));
    }, MAX_QUEUE_WAIT_MS);
    queue.push(job);
    pump();
  });
}

/** Converts a fetched body to markdown. */
export async function extractInWorker(
  input: ExtractJob,
  budgetMs: number
): Promise<ExtractedContent> {
  return (await runInWorker(input, budgetMs)) as ExtractedContent;
}

/** Reads the text of a PDF. */
export async function extractPdfInWorker(
  input: PdfJob,
  budgetMs: number
): Promise<PdfText | PdfFailure> {
  return (await runInWorker(input, budgetMs)) as PdfText | PdfFailure;
}

/** Finds a quote in a converted page, or null. */
export async function findQuoteInWorker(
  input: QuoteJob,
  budgetMs: number
): Promise<QuoteMatch | null> {
  return (await runInWorker(input, budgetMs)) as QuoteMatch | null;
}

/** Finds text that is in a page's markdown but not in its HTML. */
export async function compareInWorker(
  input: CompareJob,
  budgetMs: number
): Promise<Comparison> {
  return (await runInWorker(input, budgetMs)) as Comparison;
}
