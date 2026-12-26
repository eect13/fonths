import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

function quietRolldownChecks() {
  return {
    pluginTimings: false as const,
    ineffectiveDynamicImport: false as const,
  };
}

function fmBuildSha() {
  for (const key of ["VITE_FM_BUILD_SHA", "VERCEL_GIT_COMMIT_SHA", "GITHUB_SHA"]) {
    const value = (process.env[key] || "").trim();
    if (/^[0-9a-f]{7,40}$/i.test(value)) return value;
  }
  return "";
}
const isTauriBuild = Boolean(
  process.env.TAURI_ENV_PLATFORM || process.env.TAURI_ENV_FAMILY || process.env.TAURI_PLATFORM,
);

/** Windows: cargo / Defender lock files under src-tauri/target. Don't die on EBUSY. */
function windowsWatchGuardPlugin(): Plugin {
  return {
    name: "app-builder:watch-guard",
    apply: "serve",
    configureServer(server) {
      server.watcher.on("error", (err: NodeJS.ErrnoException) => {
        const code = err?.code;
        if (code === "EBUSY" || code === "EPERM" || code === "EACCES" || code === "UNKNOWN") {
          return;
        }
        console.error("[vite] watch error:", err);
      });
    },
  };
}

function inlineExportAllPlugin(): Plugin {
  return {
    name: "app-builder:inline-exportall",
    generateBundle(_, bundle) {
      const helper =
        "var __exportAll = (all) => { const target = {}; for (const name in all) Object.defineProperty(target, name, { get: all[name], enumerable: true }); return target; };\n";
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        if (!/import\s*\{[^}]*\bas __exportAll\b/.test(chunk.code)) continue;
        if (chunk.code.includes("_runtime.mjs") && /from ["'][^"']*_runtime/.test(chunk.code.slice(0, 400))) {
          continue;
        }
        chunk.code = chunk.code.replace(
          /import\s*\{\s*\w+\s+as\s+__exportAll\s*\}\s*from\s*["'][^"']+["'];?\r?\n?/g,
          "",
        );
        chunk.code = chunk.code.replace(/(\s*),(\s*)\w+ as __exportAll(\s*),/g, "$1,$2");
        chunk.code = chunk.code.replace(/(\s*),(\s*)\w+ as __exportAll(\s*)/g, "$1");
        chunk.code = chunk.code.replace(/(\s*)\w+ as __exportAll(\s*),/g, "$1");
        chunk.code = helper + chunk.code;
      }
    },
  };
}

/**
 * Copy the *emitted* desktop.html (hashed assets) to index.html.
 * Never copy the source desktop.html — that still points at /src/main.tsx.
 */
function tauriIndexPlugin(): Plugin {
  let outDir = "";
  return {
    name: "tauri-desktop-index",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const desktop = join(outDir, "desktop.html");
      const index = join(outDir, "index.html");
      if (!existsSync(desktop)) return;
      const html = readFileSync(desktop, "utf8");
      if (!html.includes("fm-root") || html.includes("/src/main.tsx")) return;
      copyFileSync(desktop, index);
    },
  };
}

// TanStack Start web preview + static Vite SPA build for Tauri.
export default defineConfig(({ command, isPreview }) => {
  if (isTauriBuild) {
    return {
      root: projectRoot,
      clearScreen: false,
      base: "./",
      // Relative entry — Vite 8 treats ()[]{} in *absolute* input as globs.
      // Chrome/Edge zip folders named `font-manager-main (1)` used to fail the
      // desktop pack (`input cannot contain glob characters`).
      input: "desktop.html",
      plugins: [tailwindcss(), viteReact(), tauriIndexPlugin()],
      define: { __FM_BUILD_SHA__: JSON.stringify(fmBuildSha()) },
      resolve: { tsconfigPaths: true },
      optimizeDeps: { exclude: ["wawoff2"] },
      build: {
        outDir: join(projectRoot, ".vercel", "output", "static"),
        emptyOutDir: true,
        chunkSizeWarningLimit: 900,
        rolldownOptions: {
          input: "desktop.html",
          checks: quietRolldownChecks(),
          output: {
            codeSplitting: {
              groups: [
                {
                  name: "react-vendor",
                  test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                  priority: 20,
                },
                {
                  name: "ui-vendor",
                  test: /[\\/]node_modules[\\/](@radix-ui|lucide-react|sonner|zustand)[\\/]/,
                  priority: 15,
                },
              ],
            },
          },
          onLog(level, log, defaultHandler) {
            const code = String((log as { code?: string }).code ?? "");
            if (code === "INEFFECTIVE_DYNAMIC_IMPORT" || code === "PLUGIN_TIMINGS") return;
            defaultHandler(level, log);
          },
        },
      },
    };
  }

  return {
  define: { __FM_BUILD_SHA__: JSON.stringify(fmBuildSha()) },
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 8080,
    strictPort: true,
    watch: {
      // Windows locks .pdb files in src-tauri/target while cargo compiles.
      // Watching them throws EBUSY and kills `tauri dev` (beforeDevCommand).
      ignored: [
        "**/src-tauri/**",
        "**/*.pdb",
        "**/target/**",
      ],
    },
  },
  preview: {
    host: "127.0.0.1",
    port: 8081,
    strictPort: true,
  },
  resolve: { tsconfigPaths: true },
  optimizeDeps: { exclude: ["wawoff2"] },
  plugins: [
    windowsWatchGuardPlugin(),
    tailwindcss(),
    inlineExportAllPlugin(),
    tanstackStart({
      prerender: {
        enabled: false,
      },
    }),
    ...(command === "build" || isPreview
      ? [
          nitro({
            preset: "vercel",
          }),
        ]
      : []),
    viteReact(),
  ],
  build: {
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      checks: quietRolldownChecks(),
      onLog(level, log, defaultHandler) {
        const code = String((log as { code?: string }).code ?? "");
        if (code === "INEFFECTIVE_DYNAMIC_IMPORT" || code === "PLUGIN_TIMINGS") return;
        defaultHandler(level, log);
      },
    },
  },
  };
});
