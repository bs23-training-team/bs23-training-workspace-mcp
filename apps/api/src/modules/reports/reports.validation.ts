import { BadRequestException } from '@nestjs/common';
import {
  REPORT_SECTION_NAMES,
  type ReportPeriodTypeDto,
  type ReportSectionData,
  type ReportSourceStatus,
} from '@bs23/contracts';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Same matches as /^[^\s@]+@[^\s@]+\.[^\s@]+$/ (a dot with a character on both sides in the domain), written so a long
// input without a dot cannot make the engine retry the same text again and again.
export const EMAIL_RE = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]*[^\s@]$/;

const VALID_PERIOD_TYPES: ReadonlySet<string> = new Set<ReportPeriodTypeDto>([
  'WEEKLY',
  'BIWEEKLY',
  'MONTHLY',
  'FULL',
]);

const VALID_SOURCES: ReadonlySet<string> = new Set<ReportSourceStatus>([
  'connected',
  'sample',
  'PM-entered',
  'unavailable',
]);

export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function parseIsoDate(value: string, fieldName: string): Date {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    throw new BadRequestException(`${fieldName} must be an ISO date (YYYY-MM-DD).`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || toIsoDate(parsed) !== value) {
    throw new BadRequestException(`${fieldName} is not a valid calendar date.`);
  }
  return parsed;
}

export function validatePeriodType(value: unknown): ReportPeriodTypeDto {
  if (typeof value !== 'string' || !VALID_PERIOD_TYPES.has(value)) {
    throw new BadRequestException(
      'periodType must be one of WEEKLY, BIWEEKLY, MONTHLY, or FULL.',
    );
  }
  return value as ReportPeriodTypeDto;
}

export function validateNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadRequestException(`${fieldName} is required.`);
  }
  return value.trim();
}

export interface TrainingPeriodCheck {
  inTrainingPeriod: boolean;
  outsidePeriodReason: string | null;
  resolvedStart: string;
  resolvedEnd: string;
}

/**
 * PRD FR-RPT-01 / US-79:
 * - Full-period report spans onboardDate..min(departureDate ?? today, today).
 * - A period that starts after today, ends before onboardDate, or starts after
 *   departureDate is outside the training period.
 */
export function evaluateTrainingPeriod(params: {
  periodType: ReportPeriodTypeDto;
  periodStart: string;
  periodEnd: string;
  onboardDate: string;
  departureDate: string | null;
  today: string;
}): TrainingPeriodCheck {
  const { periodType, onboardDate, departureDate, today } = params;

  const resolvedStart = periodType === 'FULL' ? onboardDate : params.periodStart;
  const fullEnd = departureDate && departureDate < today ? departureDate : today;
  const resolvedEnd = periodType === 'FULL' ? fullEnd : params.periodEnd;

  if (resolvedEnd < resolvedStart) {
    throw new BadRequestException('periodEnd cannot precede periodStart.');
  }

  if (
    resolvedStart > today ||
    resolvedEnd < onboardDate ||
    (departureDate !== null && resolvedStart > departureDate)
  ) {
    return {
      inTrainingPeriod: false,
      outsidePeriodReason: 'Outside the training period',
      resolvedStart,
      resolvedEnd,
    };
  }

  return {
    inTrainingPeriod: true,
    outsidePeriodReason: null,
    resolvedStart,
    resolvedEnd,
  };
}

/** Section names saved before a rename. A saved report keeps working: the old name is read as the new one. */
const LEGACY_SECTION_NAMES: Record<string, ReportSectionData['name']> = { 'RND feedback': 'LND feedback' };

/**
 * The sections in the order of REPORT_SECTION_NAMES, with a legacy section name read as its new name. Reports saved before
 * the LND feedback section moved to the end (7th) and was renamed show the same way as a new one.
 */
export function canonicalSections(sections: ReportSectionData[]): ReportSectionData[] {
  const renamed = sections.map((s) => {
    if (!(s.name in LEGACY_SECTION_NAMES)) return s;
    // The evidence lines of the old section carry the old word in their label too.
    return { ...s, name: LEGACY_SECTION_NAMES[s.name], lines: s.lines.map((l) => ({ ...l, label: l.label.replace('RND feedback', 'LND feedback') })) };
  });
  return [...renamed].sort((a, b) => REPORT_SECTION_NAMES.indexOf(a.name) - REPORT_SECTION_NAMES.indexOf(b.name));
}

export function validateSectionsInput(sections: unknown): ReportSectionData[] {
  if (!Array.isArray(sections) || sections.length !== REPORT_SECTION_NAMES.length) {
    throw new BadRequestException(
      `sections must contain all ${REPORT_SECTION_NAMES.length} report sections.`,
    );
  }

  const expected = new Set<string>(REPORT_SECTION_NAMES);
  const seen = new Set<string>();
  const normalized: ReportSectionData[] = [];

  for (const raw of sections) {
    if (!raw || typeof raw !== 'object') {
      throw new BadRequestException('Each report section must be an object.');
    }
    const sec = raw as Record<string, unknown>;
    const name = typeof sec.name === 'string' ? (LEGACY_SECTION_NAMES[sec.name] ?? sec.name) : sec.name;
    if (typeof name !== 'string' || !expected.has(name) || seen.has(name)) {
      throw new BadRequestException(`Invalid or duplicate report section name.`);
    }
    const sectionName = name as ReportSectionData['name'];
    seen.add(sectionName);

    if (!Array.isArray(sec.lines)) {
      throw new BadRequestException(`Section "${sectionName}" must include a lines array.`);
    }

    const lines = sec.lines.map((lineRaw) => {
      if (!lineRaw || typeof lineRaw !== 'object') {
        throw new BadRequestException(`Invalid evidence line in section "${sectionName}".`);
      }
      const line = lineRaw as Record<string, unknown>;
      if (
        typeof line.label !== 'string' ||
        typeof line.value !== 'string' ||
        typeof line.source !== 'string' ||
        !VALID_SOURCES.has(line.source)
      ) {
        throw new BadRequestException(
          `Invalid evidence line fields in section "${sectionName}".`,
        );
      }
      return {
        label: line.label,
        value: line.value,
        source: line.source as ReportSourceStatus,
        ...(typeof line.note === 'string' ? { note: line.note } : {}),
      };
    });

    const pmNote = typeof sec.pmNote === 'string' ? sec.pmNote : '';
    normalized.push({
      name: sectionName,
      lines,
      pmNote,
    });
  }

  return canonicalSections(normalized);
}

/**
 * Generates the next sequential report version string: "1.0", "2.0", "3.0", ...
 */
export function nextVersionString(existingVersions: string[]): string {
  let maxMajor = 0;
  for (const v of existingVersions) {
    const major = Number.parseInt(v.split('.')[0] ?? '0', 10);
    if (!Number.isNaN(major) && major > maxMajor) {
      maxMajor = major;
    }
  }
  return `${maxMajor + 1}.0`;
}

/**
 * PRD FR-RPT-05 & design.md §8.6 PDF filename convention:
 * `<userId>_<periodType>_<start>_<end>.pdf`
 */
export function buildReportPdfFilePath(
  userId: string,
  periodType: ReportPeriodTypeDto,
  periodStart: string,
  periodEnd: string,
): string {
  return `reports/${userId}_${periodType.toLowerCase()}_${periodStart}_${periodEnd}.pdf`;
}

export function sectionsEqual(a: ReportSectionData[], b: ReportSectionData[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((secA, i) => {
    const secB = b[i];
    if (!secB || secA.name !== secB.name || secA.pmNote !== secB.pmNote) return false;
    if (secA.lines.length !== secB.lines.length) return false;
    return secA.lines.every((lineA, j) => {
      const lineB = secB.lines[j];
      if (!lineB) return false;
      return (
        lineA.label === lineB.label &&
        lineA.value === lineB.value &&
        lineA.source === lineB.source &&
        (lineA.note ?? undefined) === (lineB.note ?? undefined)
      );
    });
  });
}
