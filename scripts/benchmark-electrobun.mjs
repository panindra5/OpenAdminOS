import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") throw new Error("This benchmark samples macOS process trees.");

const require = createRequire(import.meta.url);
const preview = fileURLToPath(new URL("../apps/desktop/electrobun", import.meta.url));
const bundle = join(preview, "build", `dev-macos-${process.arch}`, "OpenAdminOS Electrobun Preview-dev.app");
const electronMain = join(preview, "build", "benchmark-electron.mjs");
const electron = require("electron");
execFileSync("bun", ["build", join(preview, "benchmark-electron.ts"), "--target=node", "--external=electron", "--outfile", electronMain], { stdio: "inherit" });

const rendererReady = "OPENADMINOS_PREVIEW_READY";
const inputs = [
  { name: "Electrobun", bin: join(bundle, "Contents", "MacOS", "launcher"), args: [] },
  { name: "Electron", bin: electron, args: [electronMain] },
];
const samples = new Map(inputs.map(input => [input.name, []]));

for (let index = 0; index < 5; index++) {
  for (const input of index % 2 ? [...inputs].reverse() : inputs) {
    const result = await measure(input);
    samples.get(input.name).push(result);
  }
}

console.log(`${process.arch} macOS, fresh temporary profile per launch, 5 runs per host`);
for (const [name, values] of samples) {
  console.log(`${name} median ${median(values.map(value => value.start)).toFixed(0)} ms to interactive · ${median(values.map(value => value.memory)).toFixed(1)} MiB process-tree RSS`);
}
console.log(`Development files, uncompressed · Electrobun ${diskMib(bundle)} MiB · Electron ${diskMib(join(electron, "../../.."), join(preview, "dist"), electronMain)} MiB`);

function diskMib(...paths) {
  const sizes = execFileSync("du", ["-sk", ...paths], { encoding: "utf8" }).trim().split("\n");
  return (sizes.reduce((kib, line) => kib + Number.parseInt(line, 10), 0) / 1024).toFixed(1);
}

function median(values) {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
}

function processTreeRss(pid) {
  const processes = execFileSync("ps", ["-axo", "pid=,ppid=,rss="], { encoding: "utf8" })
    .trim().split("\n").map(line => line.trim().split(/\s+/).map(Number));
  const children = new Map();
  const rss = new Map();
  for (const [id, parent, memory] of processes) {
    rss.set(id, memory);
    const siblings = children.get(parent) ?? [];
    siblings.push(id);
    children.set(parent, siblings);
  }
  const queue = [pid];
  let memory = 0;
  for (const id of queue) {
    memory += rss.get(id) ?? 0;
    queue.push(...children.get(id) ?? []);
  }
  return memory / 1024;
}

async function measure(input) {
  const data = await mkdtemp(join(tmpdir(), "openadminos-desktop-benchmark-"));
  const env = { ...process.env, OPENADMINOS_ELECTROBUN_PREVIEW_DATA: data };
  delete env.ELECTRON_RUN_AS_NODE;
  const start = performance.now();
  const app = spawn(input.bin, input.args, { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const exited = new Promise(resolve => app.once("close", resolve));
  let timeout;
  try {
    const readyAt = await new Promise((resolve, reject) => {
      let output = "";
      const collect = chunk => {
        output = (output + chunk.toString()).slice(-8000);
        if (output.includes(rendererReady)) resolve(performance.now());
      };
      app.stdout.on("data", collect);
      app.stderr.on("data", collect);
      app.once("error", reject);
      app.once("close", () => reject(new Error(`${input.name} exited before the renderer loaded.\n${output}`)));
      timeout = setTimeout(() => reject(new Error(`${input.name} did not reach renderer readiness.\n${output}`)), 15000);
    });
    await delay(750);
    return { start: readyAt - start, memory: processTreeRss(app.pid) };
  } finally {
    clearTimeout(timeout);
    if (app.pid) {
      try { process.kill(-app.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
      await Promise.race([exited, delay(1000)]);
      try { process.kill(-app.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    }
    await rm(data, { force: true, recursive: true });
  }
}
