import { describe, it, expect, vi, afterEach } from "vitest";
import { runDemo } from "../src/demo.js";
import * as fetchUrl from "../src/tools/fetchUrl.js";

// The demo's claims are checked against what its sites really received.

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function demo(color = false): Promise<{ ok: boolean; output: string }> {
  const lines: string[] = [];
  const ok = await runDemo({ write: (line) => lines.push(line), color });
  return { ok, output: lines.join("\n") };
}

describe("demo command", () => {
  it("refuses the SSRF attacks and shows the leak with and without blocking", async () => {
    const { ok, output } = await demo();
    expect(ok).toBe(true);
    expect(output.match(/ REFUSED /g)).toHaveLength(3);
    expect(output).toMatch(/LEAKED {3}The site received \/log\?key=AKIAIOSFODNN7EXAMPLE/);
    expect(output).toContain("hints: possible-secret-in-url");
    expect(output).toContain("Requests the service received: 0");
    expect(output).toContain("Requests the site received: 0");
    expect(output).not.toContain("NOT REFUSED");
    expect(output).not.toContain("\u001b");
  });

  it("ignores the user's own settings and restores logging", async () => {
    vi.stubEnv("SAFE_FETCH_ALLOW_LOCAL", "true");
    vi.stubEnv("SAFE_FETCH_ALLOWLIST", "example.com");
    const before = console.error;
    expect((await demo()).ok).toBe(true);
    expect(console.error).toBe(before);
  });

  it("colors its output only when asked", async () => {
    expect((await demo(true)).output).toContain("\u001b[32mREFUSED\u001b[0m");
  });

  it("says so, and fails, if an attack gets through", async () => {
    vi.spyOn(fetchUrl, "runFetchUrl").mockResolvedValue({ content: [] });
    const { ok, output } = await demo();
    expect(ok).toBe(false);
    expect(output).toContain("NOT REFUSED");
  });
});
