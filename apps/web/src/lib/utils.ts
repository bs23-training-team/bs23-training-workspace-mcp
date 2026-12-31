
import type { Position, AttendanceMode, Resource } from "@/lib/types";

export function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

/* ---------- dates (organisation-wide local time; SRS §4 time handling) ---------- */

export function toISODate(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function todayISO() {
  return toISODate(new Date());
}

export function parseISODate(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(iso: string, n: number) {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

/** Same day-of-month `n` months later (clamped to the month's last day). */
export function addMonths(iso: string, n: number) {
  const d = parseISODate(iso);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return toISODate(d);
}

/** Week starts Monday (FR-DS-04). */
export function weekStartOf(iso: string) {
  const d = parseISODate(iso);
  const day = (d.getDay() + 6) % 7; // Mon=0
  d.setDate(d.getDate() - day);
  return toISODate(d);
}

function daysBetween(a: string, b: string) {
  return Math.round((parseISODate(b).getTime() - parseISODate(a).getTime()) / 86400000);
}

export function isWeekend(iso: string) {
  const d = parseISODate(iso).getDay();
  return d === 5 || d === 6; // Fri/Sat weekend (PRD FR-ATT-08)
}

export function formatDate(iso?: string) {
  if (!iso) return "—";
  return parseISODate(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function formatDay(iso: string) {
  return parseISODate(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

export function formatDateTime(iso?: string) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function timeAgo(iso: string) {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

/* ---------- labels ---------- */

export const POSITION_LABEL: Record<Position, string> = {
  FRONTEND: "Frontend Developer",
  BACKEND: "Backend Developer",
  FULLSTACK: "Full-Stack Developer",
  QA: "Quality Assurance",
  OTHER: "Other",
};

export const RESOURCE_LABEL: Record<Resource, string> = {
  TRAINEE: "Trainee",
  CENTRAL_RND: "Central RND",
  INDUSTRIAL_ATTACHMENT: "Industrial Attachment",
  SBU: "SBU",
};

export const MODE_LABEL: Record<AttendanceMode, string> = {
  PHYSICAL: "Physical",
  ONLINE: "Online",
};

export function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

/**
 * True for text shaped like an address: something, one "@", something, a dot with something on both sides, no spaces.
 * Answers like /^[^\s@]+@[^\s@]+\.[^\s@]+$/ for every input, but reads the text once (that pattern is quadratic on a long text).
 */
export function isEmail(e: string) {
  if (/\s/.test(e)) return false;
  const at = e.indexOf("@");
  if (at < 1 || at !== e.lastIndexOf("@")) return false;
  const domain = e.slice(at + 1);
  const dot = domain.indexOf(".", 1);
  return dot !== -1 && dot <= domain.length - 2;
}

/** `value` without the "/" characters at its end. A loop, because /\/+$/ is quadratic on a long run of slashes. */
export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
}

/** Tenure in calendar days (FR-DIR-02). */
export function tenureLabel(onboardDate: string) {
  const d = daysBetween(onboardDate, todayISO());
  if (d < 0) return "Not onboarded yet";
  return `Day ${d + 1}`;
}
