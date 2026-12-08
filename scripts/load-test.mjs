#!/usr/bin/env node
// Load test for a running API: latency of one request at a time and of --concurrency requests at once.
// With --pid (Linux only) it also reports the server's memory and CPU time per request, after subtracting
// the background CPU the pollers use while idle.
//
//   node scripts/load-test.mjs [--api URL] [--path /api/feed?limit=30] [--requests 200] [--concurrency 20] [--pid PID]
//
// Each request gets its own seed, like separate visitors. --pid must be the Node process that serves the API
// (with `npm run dev`, the child of tsx watch: `pgrep -f "src/index.ts" | tail -1`).
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    api: { type: "string", default: "http://127.0.0.1:4000" },
    path: { type: "string", default: "/api/feed?limit=30&offset=0" },
    requests: { type: "string", default: "200" },
    concurrency: { type: "string", default: "20" },
    sequential: { type: "string", default: "50" },
    pid: { type: "string" },
  },
});

const IDLE_SAMPLE_MS = 5000;
const REQUEST_TIMEOUT_MS = 60_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pid = args.pid ? Number(args.pid) : null;
const ticksPerSec = pid ? Number(execSync("getconf CLK_TCK").toString().trim()) : 100;

/** Server CPU time so far in ms (user + system), from /proc/<pid>/stat. */
function cpuMs() {
  const fields = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ");
  return ((Number(fields[11]) + Number(fields[12])) / ticksPerSec) * 1000; // utime, stime: fields 14 and 15 of the full line
}

function rssMb() {
  const kb = Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0);
  return Math.round(kb / 1024);
}

let seed = 0;
async function timedRequest() {
  seed += 1;
  const sep = args.path.includes("?") ? "&" : "?";
  const started = performance.now();
  const res = await fetch(`${args.api}${args.path}${sep}seed=${seed}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  await res.arrayBuffer();
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${args.path}`);
  return performance.now() - started;
}

function summary(label, times, wallMs) {
  const sorted = [...times].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))].toFixed(1);
  const rps = ((times.length / wallMs) * 1000).toFixed(1);
  console.log(`${label.padEnd(24)} n=${times.length} p50=${at(0.5)} ms p95=${at(0.95)} ms max=${at(1)} ms  ${rps} req/s`);
}

async function run(label, total, concurrency) {
  const times = [];
  let next = 0;
  const cpuBefore = pid ? cpuMs() : 0;
  const started = performance.now();
  const worker = async () => {
    while (next < total) {
      next += 1;
      times.push(await timedRequest());
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  const wallMs = performance.now() - started;
  summary(label, times, wallMs);
  return { wallMs, cpuMs: pid ? cpuMs() - cpuBefore : 0, count: times.length };
}

async function main() {
  await timedRequest(); // warm-up: the first request may wait for the pool to load
  let idleRate = 0;
  if (pid) {
    const before = cpuMs();
    await sleep(IDLE_SAMPLE_MS);
    idleRate = (cpuMs() - before) / IDLE_SAMPLE_MS;
    console.log(`server pid ${pid}: RSS ${rssMb()} MB, background CPU ${(idleRate * 100).toFixed(1)}% of one core`);
  }
  const seq = await run("one at a time", Number(args.sequential), 1);
  const par = await run(`${args.concurrency} at once`, Number(args.requests), Number(args.concurrency));
  if (pid) {
    for (const [label, r] of [["one at a time", seq], [`${args.concurrency} at once`, par]]) {
      const perRequest = Math.max(0, r.cpuMs - idleRate * r.wallMs) / r.count;
      console.log(`${label.padEnd(24)} server CPU ≈ ${perRequest.toFixed(1)} ms per request`);
    }
    console.log(`server RSS after load: ${rssMb()} MB`);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
