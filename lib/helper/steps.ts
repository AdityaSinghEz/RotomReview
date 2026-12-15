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
