import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { Miniflare } from "miniflare";

// Wrangler's local Worker does not inherit the shell's HTTPS proxy. Bundle the
// same Pages Functions and route OpenRouter requests through Node's fetch.
process.env.XDG_CONFIG_HOME ??= resolve(".wrangler/config");
const { unstable_readConfig } = await import("wrangler");
const config = unstable_readConfig({});
const localVars = existsSync(".dev.vars")
  ? parseEnv(readFileSync(".dev.vars", "utf8"))
  : {};
const bindings = {
  ...config.vars,
  ...localVars,
  OPENROUTER_API_KEY:
    process.env.OPENROUTER_API_KEY || localVars.OPENROUTER_API_KEY || "",
  LLM_MODEL: process.env.LLM_MODEL || localVars.LLM_MODEL || "",
};
const { OPENROUTER_API_KEY, CLOUDFLARE_API_TOKEN, ...buildEnv } = process.env;
mkdirSync(".wrangler", { recursive: true });
const buildDir = mkdtempSync(".wrangler/cloud-preview-");
let runtime;
try {
  execFileSync(
    process.execPath,
    [
      "node_modules/wrangler/bin/wrangler.js",
      "pages",
      "functions",
      "build",
      "--outdir",
      buildDir,
    ],
    { env: buildEnv, stdio: "inherit" },
  );
  runtime = new Miniflare({
    name: config.name,
    host: "127.0.0.1",
    port: 8788,
    modules: true,
    scriptPath: `${buildDir}/index.js`,
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    bindings,
    d1Databases: Object.fromEntries(
      config.d1_databases.map((db) => [db.binding, db.database_id]),
    ),
    d1Persist: ".wrangler/state/v3/d1",
    assets: {
      workerName: config.name,
      directory: config.pages_build_output_dir,
      binding: "ASSETS",
      routerConfig: {
        has_user_worker: true,
        invoke_user_worker_ahead_of_assets: true,
      },
    },
    outboundService(request) {
      const { origin, pathname } = new URL(request.url);
      if (
        origin !== "https://openrouter.ai" ||
        !["/api/v1/key", "/api/v1/chat/completions"].includes(pathname)
      ) {
        throw new Error(
          "Unexpected outbound request from the local Pages runtime",
        );
      }
      return fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        duplex: "half",
        signal: request.signal,
        redirect: "error",
      });
    },
  });
  console.log(`Local Pages preview: ${await runtime.ready}`);
  await new Promise((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
} finally {
  if (runtime) await runtime.dispose();
  rmSync(buildDir, { recursive: true, force: true });
}
