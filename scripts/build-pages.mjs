import { execFileSync } from "node:child_process";
import { rename, writeFile, stat } from "node:fs/promises";

// The authenticated Postgres job only runs in the Node deployment. Never
// prerender a response to it, or include its credentials in the public site.
const cron = "src/app/api/cron/sync-mta-assets/route.ts";
const hidden = cron + ".disabled";
if (process.env.CF_PAGES && !process.env.NEXT_PUBLIC_MAPBOX_TOKEN?.startsWith("pk.")) {
  throw new Error("Configure a public Mapbox token before publishing.");
}
await rename(cron, hidden);
try {
  execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
    env: { ...process.env, ADA_EXPORT: "1", DATABASE_URL: "", CRON_SECRET: "" },
    stdio: "inherit",
  });
} finally {
  await rename(hidden, cron);
}

const inventory = await stat("out/api/assets");
if (inventory.size < 100000) throw new Error("Missing equipment inventory");
await writeFile("out/_redirects", "/map /stations?view=map 302\n");
await writeFile("out/_headers", [
  "/api/assets",
  "  Content-Type: application/json; charset=utf-8",
  "/_next/static/*",
  "  Cache-Control: public, max-age=31536000, immutable",
  "",
].join("\n"));
