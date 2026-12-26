/**
 * Idempotency keys for XpEvent. The ledger is unique on (workspaceId, key), so reporting the
 * same fact twice must always build the same key and creates one event, never two.
 *
 * Formats:
 *   sprint:<userId>:<day>        module:<userId>:<moduleId>     final:<userId>:<finalAssessmentId>
 *   kudos:<kudosId>              quest:<questId>:<userId>       manual:<uuid>
 *   streak:<userId>:<firstDay>:<length>
 */

import { parseDay, type DayString } from '../time/org-time.js';

const SEPARATOR = ':';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A key part must be non-empty and must not contain ":" (it would make two keys collide). */
function part(name: string, value: string): string {
  if (value.trim() === '') {
    throw new Error(`Key part "${name}" must not be empty`);
  }
  if (value.includes(SEPARATOR)) {
    throw new Error(`Key part "${name}" must not contain "${SEPARATOR}"`);
  }
  return value;
}

export function sprintKey(userId: string, day: DayString): string {
  parseDay(day); // throws on anything that is not a real YYYY-MM-DD
  return `sprint:${part('userId', userId)}:${day}`;
}

export function moduleKey(userId: string, moduleId: string): string {
  return `module:${part('userId', userId)}:${part('moduleId', moduleId)}`;
}

export function finalAssessmentKey(userId: string, finalAssessmentId: string): string {
  return `final:${part('userId', userId)}:${part('finalAssessmentId', finalAssessmentId)}`;
}

export function kudosKey(kudosId: string): string {
  return `kudos:${part('kudosId', kudosId)}`;
}

export function questKey(questId: string, userId: string): string {
  return `quest:${part('questId', questId)}:${part('userId', userId)}`;
}

/**
 * One streak milestone: unique per learner, per streak (the first counted day of the run) and per length reached (a multiple
 * of the milestone days). A recompute of the same streak builds the same key, so it never pays twice; a broken streak that
 * starts again has another first day, so its milestones are new.
 */
export function streakMilestoneKey(userId: string, firstDay: DayString, length: number): string {
  parseDay(firstDay);
  if (!Number.isInteger(length) || length < 1) {
    throw new Error('Streak length must be a whole number of 1 or more');
  }
  return `streak:${part('userId', userId)}:${firstDay}:${length}`;
}

export function manualKey(uuid: string): string {
  if (!UUID_PATTERN.test(uuid)) {
    throw new Error('Manual key needs a uuid');
  }
  return `manual:${uuid}`;
}
