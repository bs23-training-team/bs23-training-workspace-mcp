import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SERVER_STARTING_TEXT } from "@/features/auth/api";
import { ServerStarting } from "@/features/auth/components/server-starting";

describe("ServerStarting", () => {
  it("says the server is starting, with no button, while the automatic checks run", () => {
    const html = renderToStaticMarkup(<ServerStarting usedUp={false} onRetry={() => undefined} />);
    expect(html).toContain("The server is starting. This can take up to a minute.");
    expect(html).toContain(SERVER_STARTING_TEXT);
    expect(html).not.toContain("Try again");
  });

  it("keeps the message and shows 'Try again' once the automatic checks are used up, without a sign-in link", () => {
    const html = renderToStaticMarkup(<ServerStarting usedUp onRetry={() => undefined} />);
    expect(html).toContain("The server is starting. This can take up to a minute.");
    expect(html).toContain("Try again");
    expect(html).toContain("You are still signed in");
    expect(html).not.toContain("/login");
  });
});
