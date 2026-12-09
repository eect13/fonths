#!/usr/bin/env node
/**
 * Launch Fonths in live local desktop preview mode (`tauri dev`) with Vite HMR.
 * Changes to React/TS/CSS reload instantly in the desktop window without
 * building NSIS/MSI installers.
 */
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const isWin = process.platform === "win32";
const tauriBin = join(root, "node_modules", ".bin", isWin ? "tauri.cmd" : "tauri");

console.log("");
console.log("  Fonths Local Desktop Preview (live Vite HMR — no installer build needed)");
console.log("  Press Ctrl+C to stop.");
console.log("");

const args = process.argv
  .slice(2)
  .map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))
  .join(" ");
const cmdLine = `"${tauriBin}" dev${args ? ` ${args}` : ""}`;

const child = isWin
  ? spawn("cmd.exe", ["/d", "/s", "/c", `"${cmdLine}"`], {
      cwd: root,
      stdio: "inherit",
      env: process.env,
      windowsVerbatimArguments: true,
    })
  : spawn(tauriBin, ["dev", ...process.argv.slice(2)], {
      cwd: root,
      stdio: "inherit",
      env: process.env,
    });

const shutdown = (signal) => {
  if (!child.killed) child.kill(signal);
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
