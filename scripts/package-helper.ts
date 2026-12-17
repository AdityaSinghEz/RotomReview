/**
 * Packs the local helper into one folder that runs with plain Node.
 *
 * Usage:
 *
 * ```
 * npm run helper:build
 * npm run helper:build -- --out helper-dist
 * node helper-dist/app/helper.mjs --python .venv\Scripts\python.exe
 * ```
 *
 * The helper and the three programs it starts are each compiled to one JavaScript file under
 * `<out>/app`, so the folder does not need `tsx`, TypeScript or this project's source. Next to them
 * go the engine's search program and the trained model, which the engine review reads. The
 * Showdown simulator that names the moves (`@pkmn/sim`) is left out of the files and is found in
 * the project's `node_modules` when there is one; without it the review shows plain move names.
 *
 * Needs `esbuild`, which comes with `tsx`; if it is missing, `npm install -D esbuild` adds it.
 */

import { existsSync } from 'node:fs';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

/** The programs to compile: the helper and the steps it starts. */
const ENTRIES = ['helper', 'download-replays', 'setup-sim', 'engine-export'];

/** Files copied as they are, from the project to the same place in the package. */
const COPIED = ['tools/engine/search.py', 'tools/engine/requirements.txt'];

const README = `RotomReview helper (packaged)

Run it with Node 22 or newer and Python that has poke-engine installed:

  node app/helper.mjs --python <path to python>

Then use the review page of the RotomReview extension. Leave this window open while you review games.
The helper listens on 127.0.0.1 only and answers only the extension's own pages.
`;

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { out: { type: 'string', default: 'helper-dist' } } });
  const out = resolve(values.out ?? 'helper-dist');

  // The name is a variable so that type checking does not depend on esbuild being installed.
  const packageName = 'esbuild';
  let esbuild: { build(options: Record<string, unknown>): Promise<unknown> };
  try {
    esbuild = (await import(packageName)) as typeof esbuild;
  } catch {
    throw new Error('esbuild is not installed. Run: npm install -D esbuild');
  }

  await rm(out, { recursive: true, force: true });
  await mkdir(join(out, 'app'), { recursive: true });
  await esbuild.build({
    entryPoints: ENTRIES.map((name) => resolve('scripts', `${name}.ts`)),
    outdir: join(out, 'app'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    // Resolved from the project's node_modules when present; the review falls back to plain names without it.
    external: ['@pkmn/sim'],
    // Lets a bundled dependency that still uses `require` keep working inside an ES module.
    banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
    legalComments: 'none',
    logLevel: 'info',
  });

  for (const file of COPIED) {
    await mkdir(dirname(join(out, file)), { recursive: true });
    await copyFile(resolve(file), join(out, file));
  }
  // The committed copy under tools/engine is used when the training output in data/ (which is not committed) is absent.
  const model = [resolve('data', 'model-rich.json'), resolve('tools', 'engine', 'model-rich.json')].find((path) => existsSync(path));
  if (model !== undefined) {
    await mkdir(join(out, 'data'), { recursive: true });
    await copyFile(model, join(out, 'data', 'model-rich.json'));
  } else {
    console.warn('No model-rich.json in data/ or tools/engine/, so it is not in the package. The engine review needs it (npm run model:train-rich).');
  }
  await writeFile(join(out, 'README.txt'), README);
  console.log(`\nPackaged the helper in ${out}\nRun it: node ${join(values.out ?? 'helper-dist', 'app', 'helper.mjs')} --python <python>`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
