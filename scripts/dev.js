import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";

const rootDir = process.cwd();
// Own process group per child, so cleanup can kill npm, the shell and node together
const detached = process.platform !== "win32";

console.log("Starting Sti-Key server and watching the extension dashboard build...");

const children = ["server", "client"].map((dir) =>
  spawn("npm", ["run", "dev"], {
    cwd: path.join(rootDir, dir),
    stdio: "inherit",
    shell: true,
    detached,
  })
);

function cleanup() {
  for (const child of children) {
    try {
      if (detached) process.kill(-child.pid, "SIGTERM");
      else child.kill("SIGTERM");
    } catch {
      // Already gone
    }
  }
  process.exit(0);
}

process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);
