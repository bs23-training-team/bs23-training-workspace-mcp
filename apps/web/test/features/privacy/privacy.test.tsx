import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import AuthLayout from "@/app/(auth)/layout";
import PrivacyPage, { DRAFT_NOTICE } from "@/features/privacy/pages/PrivacyPage";

describe("PrivacyPage", () => {
  // Rendered with no provider, no session and no API: the page must not need any of them, because nobody has to sign in to read it.
  const html = renderToStaticMarkup(<PrivacyPage />);

  it("renders without a sign-in and starts with the draft marker", () => {
    expect(DRAFT_NOTICE).toBe("Draft. Pending review by Brain Station 23 before real use.");
    expect(html).toContain(DRAFT_NOTICE);
    expect(html.indexOf(DRAFT_NOTICE)).toBeLessThan(html.indexOf("<h1"));
    expect(html).toContain("Privacy notice");
  });

  it("covers what is kept, who sees it, AI tasks, error reports, retention and who to ask", () => {
    for (const heading of ["What we keep about you", "Who can see it", "AI tasks", "Error reports", "How long we keep it", "Questions and requests"]) {
      expect(html).toContain(heading);
    }
    expect(html).toContain("The PMs of your workspace");
    expect(html).toContain("Ask the PMs of your workspace.");
    expect(html).toContain("archived");
  });

  it("says that sign-in attempt counters are kept as a hash that is not anonymous and deleted every night", () => {
    const text = html.replace(/<[^>]+>/g, "");
    expect(text).toContain(
      "Sign-in attempt counters. How many times someone tried to sign in or reset a password, from which IP address and for which account, kept as a one-way hash. The hash is not anonymous: someone with access to the database could work out the IP address. The counters are deleted every night after they expire.",
    );
  });

  it("lists the work details of Central R&D users, who enters them and who can read them", () => {
    const text = html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");
    expect(text).toContain(
      "Work details for Central R&D users. Expertise, bill type, the date since when someone is non-billed, SBU, planned status, experience and notes, as a PM enters them. The number of days since the non-billed date is calculated when it is shown, not stored. The user can read their own.",
    );
  });

  it("lists Sentry, says what its error reports hold and that they carry no personal data", () => {
    const text = html.replace(/<[^>]+>/g, "");
    expect(text).toContain("Error reports");
    expect(text).toContain("Sentry, an outside error-tracking service");
    expect(text).toContain("the name of the route, for example /directory/users/:userId");
    expect(text).toContain("Sentry receives no personal data: not your name, email address or user ID, no request content, no cookies or headers, and not the address you visited.");
    expect(text).toContain("Error reports are sent only when the server has been set up for them.");
  });

  it("links back to sign-in and asks for no data", () => {
    expect(html).toContain('href="/login"');
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
  });
});

describe("the sign-in layout", () => {
  const html = renderToStaticMarkup(<AuthLayout params={Promise.resolve({})}>{<p>form</p>}</AuthLayout>);

  it("links to the privacy notice in its footer and keeps the form in a main landmark", () => {
    expect(html).toContain('<footer');
    expect(html).toContain('href="/privacy"');
    expect(html).toContain(">Privacy<");
    expect(html).toMatch(/<main[^>]*>[\s\S]*<p>form<\/p>[\s\S]*<\/main>/);
  });
});
