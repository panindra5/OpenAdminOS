import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const cwd = join(root, "apps", "desktop", "electrobun");
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("Run this command as an npm script from the repository root.");

const require = createRequire(import.meta.url);
const vite = join(dirname(require.resolve("vite/package.json")), "bin", "vite.js");
const tool = [npmCli, "exec", "--yes", "--package=electrobun@2.0.8", "--", "electrobun"];

function run(args) {
  const child = spawnSync(process.execPath, args, { cwd, stdio: "inherit" });
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
}

run([...tool, "prepare", "--env=dev"]);
run([vite, "build"]);
run([...tool, "build", "--env=dev"]);
if (!process.argv.includes("--build-only")) run([...tool, "run", "--env=dev"]);
