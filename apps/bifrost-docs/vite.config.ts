import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

function readBifrostEnv() {
  // `solution start` deliberately supplies `/` plus a short-lived proxy token.
  // For direct Vite runs, use only this Solution's binding file. Never walk
  // into parent workspaces or accept an unrelated inherited access token.
  const proxied = process.env.BIFROST_API_URL === "/";
  const out = {
    url: proxied ? "/" : "",
    token: proxied ? process.env.BIFROST_ACCESS_TOKEN || "" : "",
  };
  const appDir = dirname(fileURLToPath(import.meta.url));
  const envPath = join(appDir, "..", "..", ".env");
  if (!proxied && existsSync(envPath)) {
    for (const line of readFileSync(envPath, "utf8").split("\n")) {
      const match = line.match(/^\s*BIFROST_API_URL\s*=\s*(.*)\s*$/);
      if (!match) continue;
      out.url = match[1].replace(/^["']|["']$/g, "");
    }
  }
  if (!out.token) {
    try {
      const args = ["auth", "token"];
      if (out.url) args.push("--url", out.url);
      const credentials = JSON.parse(execFileSync("bifrost", args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }));
      if (!out.url || credentials.api_url !== out.url) {
        throw new Error("Bifrost credential URL does not match the Solution binding");
      }
      if (credentials.access_token) out.token = credentials.access_token;
    } catch {
      // The deployed bootstrap supplies per-viewer credentials.
    }
  }
  return out;
}

export default defineConfig(({ command }) => {
  const env = readBifrostEnv();
  const define = command === "serve" ? {
    "import.meta.env.VITE_BIFROST_API_URL": JSON.stringify(env.url),
    "import.meta.env.VITE_BIFROST_TOKEN": JSON.stringify(env.token),
    "import.meta.env.VITE_BIFROST_APP_ID": JSON.stringify(process.env.VITE_BIFROST_APP_ID || ""),
    "import.meta.env.VITE_BIFROST_ORG_ID": JSON.stringify(process.env.VITE_BIFROST_ORG_ID || null),
  } : {};
  return { plugins: [react(), tailwindcss()], resolve: { alias: { "@": resolve(dirname(fileURLToPath(import.meta.url)), "src") } }, define };
});
