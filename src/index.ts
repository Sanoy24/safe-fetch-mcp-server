#!/usr/bin/env node
import type { Server } from "node:http";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.js";
import {
  applyCompatFlags,
  ConfigError,
  getConfig,
  isLoopbackHost,
  loadHttpConfig
} from "./config.js";
import { createHttpApp } from "./httpApp.js";
import { LeakTracker } from "./security/leakGuard.js";
import { runtimeWarning } from "./security/runtime.js";

// stdout is reserved for MCP protocol traffic in stdio mode; log only to stderr.

function startStdio(): void {
  // Serves both protocol eras: the client's first message picks one for the connection.
  // Stdio has one client, so one leak budget covers the whole process. HTTP mode has no
  // session to attach a budget to, and only checks URLs for known secret shapes.
  const leakTracker = new LeakTracker();
  serveStdio(() => createServer({ leakTracker }), {
    onerror: (err) => console.error("stdio transport error:", err.message)
  });
  console.error("safe-fetch-mcp-server running on stdio");
}

async function startHttp(): Promise<Server> {
  // The rate limiter for the /mcp endpoint lives inside createHttpApp
  // (httpApp.ts), not here — see SAFE_FETCH_RATE_LIMIT_MAX/_WINDOW_MS.
  const httpConfig = loadHttpConfig();
  // loadHttpConfig has already refused this without a token or an explicit opt-out.
  if (!isLoopbackHost(httpConfig.host)) {
    console.error(
      httpConfig.httpToken === undefined
        ? `WARNING: HTTP mode is bound to ${httpConfig.host} with no token, because ` +
            "SAFE_FETCH_HTTP_INSECURE is set. Anyone who can reach this address can make it " +
            "fetch URLs. Only do this behind your own authenticating proxy."
        : `HTTP mode is bound to ${httpConfig.host} and requires a bearer token. Use TLS in ` +
            "front of it: over plain HTTP, the token can be read on the network."
    );
  }
  const app = createHttpApp(httpConfig);

  return new Promise<Server>((resolve, reject) => {
    const httpServer = app.listen(httpConfig.port, httpConfig.host, () => {
      console.error(
        `safe-fetch-mcp-server listening on http://${httpConfig.host}:${httpConfig.port}/mcp`
      );
      resolve(httpServer);
    });
    // Logs unconditionally: reject() only affects this startup promise and becomes
    // a safe no-op once it has settled, so without a log a post-startup error
    // (e.g. EMFILE during accept()) would otherwise vanish silently.
    httpServer.on("error", (err) => {
      console.error("HTTP server error:", err);
      reject(err);
    });
  });
}

function shutDownOnSignal(httpServer: Server): void {
  const shutDown = (signal: NodeJS.Signals): void => {
    console.error(`Received ${signal}, shutting down.`);
    httpServer.close(() => process.exit(0));
    // Don't let a stuck keep-alive connection block exit forever.
    httpServer.closeIdleConnections();
    setTimeout(() => process.exit(0), 5_000).unref();
  };
  process.once("SIGINT", shutDown);
  process.once("SIGTERM", shutDown);
}

// In stdio mode the client owns our stdout. If it disconnects while a response is being
// written, the write fails with EPIPE. That just means the client is gone, so exit
// quietly instead of crashing with a stack trace.
process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EPIPE" || err.code === "ERR_STREAM_DESTROYED") process.exit(0);
  throw err;
});

async function main(): Promise<void> {
  applyCompatFlags(process.argv.slice(2));

  const warning = runtimeWarning();
  if (warning) console.error(warning);

  if (process.argv[2] === "demo") {
    const { runDemo } = await import("./demo.js");
    const ok = await runDemo({
      write: (line) => process.stdout.write(`${line}\n`),
      color: process.stdout.isTTY === true && !process.env["NO_COLOR"]
    });
    if (!ok) process.exitCode = 1;
    return;
  }

  // Validate every setting before accepting any request.
  if (getConfig().pdf) {
    const { findPdfjs, PDFJS_INSTALL_HELP } = await import("./content/pdf.js");
    if (!findPdfjs()) {
      throw new ConfigError(`SAFE_FETCH_PDF is on, but ${PDFJS_INSTALL_HELP}`);
    }
  }

  // --http is a shell-agnostic alternative to TRANSPORT=http (which only works as an
  // inline env-var prefix in POSIX shells, not PowerShell/cmd.exe).
  const wantsHttp =
    process.env["TRANSPORT"] === "http" || process.argv.includes("--http");
  if (wantsHttp) {
    shutDownOnSignal(await startHttp());
  } else {
    startStdio();
  }
}

main().catch((err: unknown) => {
  if (err instanceof ConfigError) {
    console.error(`safe-fetch-mcp-server: invalid configuration. ${err.message}`);
  } else {
    console.error("Fatal error starting safe-fetch-mcp-server:", err);
  }
  process.exit(1);
});
