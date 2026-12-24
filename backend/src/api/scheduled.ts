import type { ScheduledEvent } from 'aws-lambda';
import { syncAll } from './lib/sync.js';

export async function handler(_event: ScheduledEvent) {
  await syncAll();
}
