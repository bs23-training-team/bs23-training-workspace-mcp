import { BadRequestException } from '@nestjs/common';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar day written as YYYY-MM-DD. */
function isDay(value: string): boolean {
  return DATE.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
}

/**
 * The rules of a departure date that Edit user and Active share (days are YYYY-MM-DD, `today` is the organisation's today):
 * a real date, after the onboarding date and, when `afterToday` is set, after today.
 */
export function checkDepartureDate(departure: string, onboard: string, today: string, afterToday: boolean): void {
  if (!isDay(departure)) throw new BadRequestException('Enter dates as YYYY-MM-DD.');
  if (departure <= onboard) throw new BadRequestException('The departure date must be after the onboarding date.');
  if (afterToday && departure <= today) throw new BadRequestException('The departure date has already passed. Choose a date after today.');
}
