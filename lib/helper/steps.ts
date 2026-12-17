/**
 * How the helper starts its steps.
 *
 * The helper runs three of the project's scripts as separate programs: the replay download, the
 * Showdown build and the position export. In the project they are TypeScript files run through
 * `tsx`. In the packaged helper (see `scripts/package-helper.ts`) each has been compiled to one
 * JavaScript file next to the helper, and Node runs that file directly, so nothing in the package
 * needs the project's tools.
 */

/** The programs the helper starts. */
export type StepName = 'download-replays' | 'setup-sim' | 'engine-export';

/** True when the helper is running as a packaged file rather than as a TypeScript source file. */
export function isBundled(moduleUrl: string): boolean {
  return /\.m?js(?:[?#].*)?$/.test(moduleUrl);
}

/**
 * The arguments that make Node run a step, to go after the Node executable and before the step's own arguments.
 *
 * @param appDir - The folder holding the packaged files, used only when `bundled` is true.
 */
export function stepArgs(name: StepName, bundled: boolean, appDir: string): string[] {
  if (!bundled) return ['--import', 'tsx', `scripts/${name}.ts`];
  return [`${appDir.replace(/[\\/]+$/, '')}/${name}.mjs`];
}

/**
 * A copy of `env` with `dirs` put in front of the program search path.
 *
 * The packaged Windows helper carries its own Node and Git and finds them by putting their folders first, so the steps
 * that start `git` and `npm` work on a computer that has neither installed. Windows names the variable `Path` and
 * compares names without regard to case, while a plain object does not, so the existing spelling is reused instead of
 * adding a second variable that the child would ignore.
 *
 * @param delimiter - The separator between folders: `;` on Windows, `:` elsewhere.
 */
export function withPath(env: NodeJS.ProcessEnv, dirs: readonly string[], delimiter: string): NodeJS.ProcessEnv {
  if (dirs.length === 0) return { ...env };
  const key = Object.keys(env).find((name) => name.toLowerCase() === 'path') ?? 'PATH';
  const existing = env[key];
  const front = dirs.join(delimiter);
  return { ...env, [key]: existing === undefined || existing === '' ? front : `${front}${delimiter}${existing}` };
}
