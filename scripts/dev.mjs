// Runs the API and the web app together. The web app serves port 4000 and
// proxies /api to the API on 4001.
import { spawn, spawnSync } from "node:child_process";

const npm = process.env.npm_execpath;

if (!npm) {
  console.error("Run this with: npm run dev");
  process.exit(1);
}

const run = (script, env) =>
  spawn(process.execPath, [npm, "run", script], {
    stdio: "inherit",
    env: { ...process.env, ...env }
  });

const children = [
  run("dev:api", { PORT: "4001" }),
  run("dev:web", { COMMITOPSY_API_URL: "http://localhost:4001" })
];

// On Windows, kill() would leave the servers that npm started running.
function stop({ pid }) {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"]);
  } else {
    process.kill(pid);
  }
}

// Neither half is useful alone, so the first exit stops the other.
for (const child of children) {
  child.on("exit", (code) => {
    for (const other of children) {
      if (other.exitCode === null && other.signalCode === null) stop(other);
    }
    process.exitCode ??= code ?? 0;
  });
}
