// Owner: E01. Types shared by apps/api and apps/web for the dashboard module.
// Already re-exported from src/index.ts: do not edit that file.


/** A skill sector. A user's position decides it; QA belongs to `sqa`. */
export type DashboardSector = 'frontend' | 'backend' | 'fullstack' | 'sqa' | 'other';

/** Day counts by the dashboard's attendance rule. */
export interface DashboardAttendanceTally {
  /** On time: a record with no late minutes. */
  present: number;
  /** A record with late minutes. */
  late: number;
  wfh: number;
  absent: number;
  leave: number;
  /** Working days with no ERP data yet, today included while it has not ended. Not counted in `rate`. */
  notSynced: number;
  /** present + late + wfh + absent + leave + notSynced */
  workdays: number;
  /** (present + late + wfh) ÷ (present + late + wfh + absent), whole percent. null when nothing is countable. */
  rate: number | null;
}

export interface DashboardSectorGrowthRow {
  sector: DashboardSector;
  /** Active users of the PM in this sector. */
  trainees: number;
  /** Average skill score per month, in the order of `months`. A missing month repeats the one before. */
  values: number[];
  base: number;
  current: number;
  /** (current − base) ÷ base × 100; 0 when base is 0. */
  growth: number;
  growthSeries: number[];
}

/** GET /dashboard/pm. Every figure covers only the users the signed-in PM manages. */
export interface PmDashboardResponse {
  /** Today in Asia/Dhaka, YYYY-MM-DD. */
  today: string;
  /** Weekend or public holiday. */
  isHoliday: boolean;
  users: { total: number; active: number; inactive: number };
  /** Active users per sector. `other` is listed only when it has users. */
  sectors: { sector: DashboardSector; count: number }[];
  pendingCourseRequests: number;
  attendance: DashboardAttendanceTally;
  topPerformers: { userId: string; name: string; sector: DashboardSector; marks: number; total: number }[];
  /** Course assignments of active users. Completed = every lesson done. */
  courses: { active: number; completed: number };
  /**
   * One per active user, assigned course and approved question set.
   * `submitted`: an attempt exists (PENDING_OFFLINE included).
   * `overdue`: no attempt and the assignment's due date has passed.
   * `inProgress`: no attempt, not overdue, and course progress is above zero. It does not mean that
   * an attempt is running.
   */
  exams: { submitted: number; inProgress: number; overdue: number };
  /** Today's submissions. On a weekend or holiday (`isHoliday`) `notDone` is not a missed sprint. */
  sprint: { done: number; notDone: number; eligible: number };
  /**
   * The averages come from SectorSnapshot, which is stored per workspace, so every PM sees the same
   * ones. `trainees` in a row counts only the signed-in PM's users (docs/architecture.md section 4.3).
   */
  growth: { months: string[]; rows: DashboardSectorGrowthRow[] };
}

/** Where one final assessment or Progress Check of the caller stands. A score exists only for a course final a PM confirmed. */
export type DashboardFinalAssessmentStatus = 'ASSIGNED' | 'IN_PROGRESS' | 'SUBMITTED' | 'WAITING_FOR_REVIEW' | 'RESULT_READY';

export interface DashboardFinalAssessmentItem {
  id: string;
  kind: 'COURSE_FINAL' | 'PROGRESS_CHECK';
  /** "Final assessment: <course title>", "Weekly Progress Check" or "Monthly Progress Check". */
  title: string;
  status: DashboardFinalAssessmentStatus;
  score: number | null;
}

export interface DashboardFinalAssessments {
  /** Every assessment of the caller. `items` holds the newest 5. */
  total: number;
  /** Assigned or in progress. */
  waiting: number;
  /** A course final the PM confirmed. */
  resultsReady: number;
  items: DashboardFinalAssessmentItem[];
}

/** GET /dashboard/me. The signed-in user's own figures. */
export interface TraineeDashboardResponse {
  today: string;
  courses: { total: number; completed: number; inProgress: number; upcoming: number; overall: number };
  /** The started, unfinished course that is due first. */
  current: {
    courseId: string;
    title: string;
    pct: number;
    nextUp: { moduleId: string; lessonId: string; title: string } | null;
  } | null;
  /** `completed` and `attempts` include PENDING_OFFLINE attempts; `average` does not. */
  assessments: {
    total: number;
    completed: number;
    upcoming: number;
    attempts: number;
    /** Mean percentage of every scored attempt, null when there is none. */
    average: number | null;
    next: { setId: string; title: string } | null;
  };
  /** The caller's final assessments and Progress Checks, newest first. */
  finalAssessments: DashboardFinalAssessments;
  /** From the first day of this month to today. */
  attendance: DashboardAttendanceTally & { from: string; notSyncedDays: string[] };
}

/**
 * One row of the PM "All Users" table: three figures that belong to other modules (course progress, attendance, the
 * sprint of the last two weeks), for one user. Read-only.
 */
export interface UserProgressSummary {
  userId: string;
  /** From the learning roadmap: how many assigned courses, how many are 100% done, and the overall content progress. */
  courses: { total: number; completed: number; overallPct: number };
  /** From the first day of this month to today, by the same day rules as the dashboards. `rate` is null while no day counts. */
  attendance: { attended: number; absent: number; leave: number; notSynced: number; rate: number | null };
  /** The last 14 days. `workdays` leaves out weekends, public holidays and days before the user's onboarding date. */
  sprint: {
    from: string;
    to: string;
    workdays: number;
    submittedDays: number;
    tasks: number;
    tasksDone: number;
    /** Tasks the owner confirmed, and tasks still waiting for the owner's answer. */
    verified: number;
    awaiting: number;
  };
}

/** The answer of GET /dashboard/pm/user-summaries?ids=BS23001,BS23002 (PM only). Users that are not found are left out. */
export interface UserProgressSummaryResponse {
  items: UserProgressSummary[];
}
