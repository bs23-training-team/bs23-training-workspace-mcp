import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Scrim } from "@/components/ui/scrim";

describe("Scrim (the dimmed area behind a dialog or the side menu)", () => {
  it("is a real button, so Enter and Space and a click work natively, with a name for screen readers", () => {
    const html = renderToStaticMarkup(<Scrim label="Close dialog" onClose={() => undefined} />);
    expect(html).toMatch(/^<button type="button"/);
    expect(html).toContain('aria-label="Close dialog"');
  });

  it("adds no tab stop and is not hidden from assistive technology", () => {
    const html = renderToStaticMarkup(<Scrim label="Close menu" onClose={() => undefined} />);
    expect(html).toContain('tabindex="-1"');
    expect(html).not.toContain("aria-hidden");
  });

  it("keeps the extra classes the caller passes", () => {
    expect(renderToStaticMarkup(<Scrim label="Close menu" className="bg-slate-900/40" onClose={() => undefined} />)).toContain("bg-slate-900/40");
  });

  it("the dialog and the mobile menu use it, with no click handler left on a plain div", () => {
    const dialog = readFileSync("src/components/ui/dialog.tsx", "utf8");
    expect(dialog).toContain("closesOnBackdropClick(persistent) && <Scrim");
    expect(dialog).not.toContain("onMouseDown");
    const shell = readFileSync("src/features/shell/components/app-shell.tsx", "utf8");
    expect(shell).toContain('<Scrim label="Close menu"');
    expect(shell).not.toMatch(/<div[^>]*onClick/);
  });
});
