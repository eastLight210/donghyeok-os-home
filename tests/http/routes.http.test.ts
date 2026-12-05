import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs against the built Worker (`npm run build` first) through `vite preview`,
// which serves dist/ in workerd like production. Guards status codes and content
// types across framework upgrades.

let server: ChildProcess | undefined;
let base = "";
let output = "";

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(new Error("no port"))));
    });
  });

const waitForServer = async (url: string, timeoutMs: number) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server?.exitCode !== null && server?.exitCode !== undefined) {
      throw new Error(`vite preview exited early:\n${output}`);
    }
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`vite preview did not start within ${timeoutMs}ms:\n${output}`);
};

beforeAll(async () => {
  if (!existsSync("dist/server/index.js")) {
    throw new Error("dist/ is missing: run `npm run build` before `npm run test:http`.");
  }
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn("node_modules/.bin/vite", ["preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    detached: true,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout?.on("data", (chunk) => (output += chunk));
  server.stderr?.on("data", (chunk) => (output += chunk));
  await waitForServer(`${base}/`, 60_000);
}, 70_000);

afterAll(() => {
  // Kill the whole process group: vite preview starts workerd as a child.
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      // Already stopped.
    }
  }
});

const isHtml = (response: Response) => expect(response.headers.get("content-type")).toMatch(/^text\/html\b/);

describe("built Worker routes", () => {
  it.each(["/", "/?app=projects", "/?app=blog", "/?app=now", "/?app=contact"])("GET %s returns the HTML home", async (path) => {
    const response = await fetch(`${base}${path}`);
    expect(response.status).toBe(200);
    isHtml(response);
    expect(await response.text()).toContain("<title>Dylan Kim");
  });

  it.each(["/no-such-page", "/api/no-such-route", "/robots.txt", "/sitemap.xml"])(
    "unknown path %s returns 404 with an HTML page",
    async (path) => {
      const get = await fetch(`${base}${path}`);
      expect(get.status).toBe(404);
      isHtml(get);
      const body = await get.text();
      expect(body).toMatch(/<html[\s>]/);
      expect(body).toContain("404");

      const head = await fetch(`${base}${path}`, { method: "HEAD" });
      expect(head.status).toBe(404);
      isHtml(head);
    },
  );
});
