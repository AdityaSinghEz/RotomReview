/**
 * What the review page and the local helper say to each other.
 *
 * The helper (`scripts/helper.ts`) runs on the player's own computer, listens on the loopback
 * address only, and runs the engine review for one replay at a time. The review page asks it to
 * start a review and polls for the result.
 */

import { isReviewData, type ReviewData } from '../review/review-data';

/** Port the helper listens on unless told otherwise. */
export const HELPER_PORT = 8765;

/** Address the page reaches the helper at. */
export const HELPER_ORIGIN = `http://127.0.0.1:${HELPER_PORT}`;

/** The steps of a review, in order. */
export type JobStep = 'queued' | 'download' | 'sim' | 'export' | 'search' | 'report';

/** Progress through the search, the long step. */
export interface JobProgress {
  done: number;
  total: number;
}

/** What the helper knows about the review of one replay. */
export type JobStatus =
  | { status: 'none'; id: string }
  | { status: 'running'; id: string; step: JobStep; detail: string; progress: JobProgress | null; startedAt: number }
  | { status: 'failed'; id: string; step: JobStep; error: string; log: string[] }
  | { status: 'done'; id: string; review: ReviewData };

/** What the helper says about itself. */
export interface HelperInfo {
  app: 'ps-review-helper';
  /** The python the helper will use was found. */
  python: boolean;
  /** `data/model-rich.json` exists, which the export step needs. */
  model: boolean;
  /** A review is running right now, for this replay id. */
  currentId: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** True when a value is a {@link HelperInfo}. */
export function isHelperInfo(value: unknown): value is HelperInfo {
  return (
    isRecord(value) &&
    value.app === 'ps-review-helper' &&
    typeof value.python === 'boolean' &&
    typeof value.model === 'boolean' &&
    (value.currentId === null || typeof value.currentId === 'string')
  );
}

const STEPS: readonly string[] = ['queued', 'download', 'sim', 'export', 'search', 'report'];

/** True when a value is a {@link JobStatus}. A finished review must itself pass {@link isReviewData}. */
export function isJobStatus(value: unknown): value is JobStatus {
  if (!isRecord(value) || typeof value.id !== 'string') return false;
  switch (value.status) {
    case 'none':
      return true;
    case 'running':
      return (
        typeof value.step === 'string' &&
        STEPS.includes(value.step) &&
        typeof value.detail === 'string' &&
        typeof value.startedAt === 'number' &&
        (value.progress === null || (isRecord(value.progress) && typeof value.progress.done === 'number' && typeof value.progress.total === 'number'))
      );
    case 'failed':
      return typeof value.step === 'string' && typeof value.error === 'string' && Array.isArray(value.log);
    case 'done':
      return isReviewData(value.review);
    default:
      return false;
  }
}

/** A short sentence for each step, for the progress line on the page. */
export const STEP_TEXT: Record<JobStep, string> = {
  queued: 'Waiting to start',
  download: 'Downloading the replay',
  sim: 'Building the Showdown version this game used (first time only, can take several minutes)',
  export: 'Replaying the game turn by turn',
  search: 'The engine is searching every turn',
  report: 'Writing the review',
};

/** Where the packaged helper is downloaded: the newest release of the project on GitHub. */
export const HELPER_DOWNLOAD_URL = 'https://github.com/AdityaSinghEz/showdown-extension/releases/latest';
