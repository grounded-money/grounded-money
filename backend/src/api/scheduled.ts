import type { ScheduledEvent } from 'aws-lambda';
import { syncAll } from './lib/sync.js';
import { maybeRunDigest } from './lib/alerts.js';

/**
 * Daily schedule: full sync (which writes the snapshot and runs budget /
 * price alerts). Hourly schedule delivers {"digestCheck":true} and only
 * runs the weekly summary when the configured NY day/hour matches —
 * {"digestCheck":true,"force":true} bypasses the schedule for manual runs.
 */
export async function handler(event: ScheduledEvent) {
  const input = event as unknown as Record<string, unknown>;
  if (input?.digestCheck === true) {
    await maybeRunDigest(input.force === true);
    return { ok: true };
  }
  await syncAll();
  return { ok: true };
}
