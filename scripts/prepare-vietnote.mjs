import { createWriteStream } from "node:fs";
import { cp, mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const manifest = JSON.parse(await readFile(join(root, "src/lib/speech/vietnote-assets.json"), "utf8"));
const assets = join(root, "public/speech/vietnote", manifest.version);
const model = join(assets, "model");
const require = createRequire(import.meta.url);
const runtime = dirname(require.resolve("@sherpaw/asr"));
await mkdir(model, { recursive: true });

await Promise.all(Object.entries(manifest.files).map(async ([name, size]) => {
  const path = join(model, name);
  if ((await stat(path).catch(() => null))?.size === size) return;
  const temporary = `${path}.${process.pid}.tmp`;
  const url = `https://huggingface.co/Kaisye/VietNote-Zipformer-78M-Streaming/resolve/${manifest.revision}/streaming/int8/${name}`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok || !response.body) throw new Error(`VietNote download failed (${response.status}): ${name}`);
    await pipeline(response.body, createWriteStream(temporary));
    if ((await stat(temporary)).size !== size) throw new Error(`Incomplete VietNote asset: ${name}`);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}));

await cp(runtime, join(assets, "runtime"), { recursive: true, filter: (path) => !path.endsWith(".d.ts") });
await cp(join(runtime, "../LICENSE"), join(assets, "SHERPAW-LICENSE.txt"));
console.log(`VietNote assets ready (${manifest.version}).`);
