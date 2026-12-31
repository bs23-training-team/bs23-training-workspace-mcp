import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ForgotPasswordPage, { NO_EMAIL_HINT } from "@/features/auth/pages/ForgotPasswordPage";

describe("ForgotPasswordPage", () => {
  it("tells the person to ask the PM when no email arrives, and keeps the form", () => {
    const html = renderToStaticMarkup(<ForgotPasswordPage />);
    expect(NO_EMAIL_HINT).toBe("If you do not receive an email, ask your PM to reset your password.");
    expect(html).toContain("If you do not receive an email, ask your PM to reset your password.");
    expect(html).toContain("Send reset link");
  });
});
