import Link from "next/link";

/** Shown at the top of the page until Brain Station 23 has reviewed the text. */
export const DRAFT_NOTICE = "Draft. Pending review by Brain Station 23 before real use.";

/**
 * The privacy notice. Public: no sign-in, no session check, no data from the API.
 * Every statement here comes from the database schema (apps/api/prisma/schema) and the code of the API.
 */
export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-8">
      <p role="note" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
        {DRAFT_NOTICE}
      </p>

      <h1 className="mt-6 text-3xl font-semibold">Privacy notice</h1>
      <p className="mt-2 text-muted">
        This page explains what the BS23 Training Workspace keeps about you, who can see it, and who to ask. It is written for trainees, PMs and anyone else with an account.
      </p>

      <section aria-labelledby="stored" className="mt-8">
        <h2 id="stored" className="text-xl font-semibold">What we keep about you</h2>
        <ul className="mt-3 list-disc space-y-2 pl-6">
          <li>
            <strong>Your account.</strong> Your user ID, name and work email, your role and position, your start date and, if there is one, your departure date. Your password is kept only as a hash, so nobody can read it. We also keep your sign-ins: a short description of the device, when you were last seen, and when each sign-in ends.
          </li>
          <li>
            <strong>Your profile.</strong> A photo and a short bio if you add them, your team, your skills, and the feedback notes that PMs write about you.
          </li>
          <li>
            <strong>Work details for Central R&amp;D users.</strong> Expertise, bill type, the date since when someone is non-billed, SBU, planned status, experience and notes, as a PM enters them. The number of days since the non-billed date is calculated when it is shown, not stored. The user can read their own.
          </li>
          <li>
            <strong>Your sprint work.</strong> Your daily sprint tasks (title, description, planned and actual hours, blockers), when you submitted each day, and your rows in the daily sprint sheet.
          </li>
          <li>
            <strong>Attendance and leave.</strong> Your entry and exit times, hours and late minutes, whether a day was an office trip, your meeting attendance, your leave requests with their reasons, and your requests to fix an attendance record, with the reason you gave.
          </li>
          <li>
            <strong>Assessments.</strong> Your answers, marks and results for the Skill Assessment, the Progress Check and course assessments, the reports written about them, your retake requests, and what happened during a timed assessment (for example when you left the page, or copied or pasted text).
          </li>
          <li>
            <strong>Learning progress.</strong> The courses assigned to you, the lessons you finished and the state of each topic.
          </li>
          <li>
            <strong>Recognition.</strong> Your XP and streak, your levels, the badges awarded to you with the reason, the kudos you send and receive, and whether you hide yourself from the leaderboard.
          </li>
          <li>
            <strong>Notices.</strong> The notices sent to you and your notice settings.
          </li>
          <li>
            <strong>Sign-in attempt counters.</strong> How many times someone tried to sign in or reset a password, from which IP address and for which account, kept as a one-way hash. The hash is not anonymous: someone with access to the database could work out the IP address. The counters are deleted every night after they expire.
          </li>
        </ul>
      </section>

      <section aria-labelledby="who" className="mt-8">
        <h2 id="who" className="text-xl font-semibold">Who can see it</h2>
        <ul className="mt-3 list-disc space-y-2 pl-6">
          <li>
            <strong>You</strong> see your own data.
          </li>
          <li>
            <strong>The PMs of your workspace</strong> see the data of every trainee in the workspace, whichever PM created the account. Some entries, such as the reason for a streak freeze, are for PMs only.
          </li>
          <li>
            <strong>Other trainees</strong> do not see your records. They see your name, level and XP on the leaderboard unless you hide yourself in your settings, and kudos you sent to them or received from them.
          </li>
        </ul>
      </section>

      <section aria-labelledby="ai" className="mt-8">
        <h2 id="ai" className="text-xl font-semibold">AI tasks</h2>
        <p className="mt-3">
          Some work is done by an AI assistant that a PM connects to the workspace: writing assessment questions, grading written answers, writing Progress Check reports and suggesting courses. The workspace does not send your data to an AI service by itself. When the PM&apos;s assistant picks up a task, the workspace gives it the context of that task, for example the questions, your written answers, the topics and the titles of your recent sprint tasks. That context has no name, email address or user ID. The assistant&apos;s answer is saved back in the workspace. What the assistant&apos;s provider does with the context is covered by the PM&apos;s own agreement with that provider.
        </p>
      </section>

      <section aria-labelledby="email" className="mt-8">
        <h2 id="email" className="text-xl font-semibold">Email and cookies</h2>
        <p className="mt-3">
          When email is switched on, a password reset message goes through an outside email service. It holds your email address and the reset link. The site uses cookies only to keep you signed in. It has no advertising or analytics cookies.
        </p>
      </section>

      <section aria-labelledby="errors" className="mt-8">
        <h2 id="errors" className="text-xl font-semibold">Error reports</h2>
        <p className="mt-3">
          When the server hits an unexpected error (a failure on our side, not a wrong password or a page that does not exist), it can send a short technical report to Sentry, an outside error-tracking service. Sentry receives the kind of error, the place in the code where it happened, the name of the route, for example <code>/directory/users/:userId</code>, and a short error message in which email addresses, user IDs and sign-in tokens are hidden. Sentry receives no personal data: not your name, email address or user ID, no request content, no cookies or headers, and not the address you visited. Error reports are sent only when the server has been set up for them.
        </p>
      </section>

      <section aria-labelledby="keep" className="mt-8">
        <h2 id="keep" className="text-xl font-semibold">How long we keep it</h2>
        <p className="mt-3">
          Records are kept. Nothing is deleted on a timer. When your departure date has passed, your account is archived: you are signed out, your sign-ins end and any unused password reset link stops working. Your records stay, and a PM can reactivate the account by giving a new departure date. A PM can also delete a course, which deletes the assessment records tied to that course.
        </p>
      </section>

      <section aria-labelledby="ask" className="mt-8">
        <h2 id="ask" className="text-xl font-semibold">Questions and requests</h2>
        <p className="mt-3">
          Ask the PMs of your workspace. They can correct your details, reset your password, and archive or reactivate your account.
        </p>
      </section>

      <p className="mt-10 text-sm">
        <Link href="/login" className="font-medium text-brand-600 underline">
          Back to sign in
        </Link>
      </p>
    </main>
  );
}
