import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { canDiscard } from "../generate-progress";
import { DISCARD_CONFIRM_TEXT, DiscardDraftControl } from "./DiscardDraftControl";

const noop = () => undefined;
const render = (patch: Partial<Parameters<typeof DiscardDraftControl>[0]> = {}) =>
  renderToStaticMarkup(
    <DiscardDraftControl confirming={false} busy={false} error={null} onAsk={noop} onConfirm={noop} onCancel={noop} {...patch} />,
  );

describe("DiscardDraftControl", () => {
  it("shows a Discard button first, with no question yet", () => {
    const html = render();
    expect(html).toContain("Discard draft");
    expect(html).not.toContain(DISCARD_CONFIRM_TEXT);
  });

  it("asks the confirm question before anything is deleted", () => {
    const html = render({ confirming: true });
    expect(html).toContain("Discard this draft? The lessons written so far are deleted.");
    expect(html).toContain(">Discard<");
    expect(html).toContain(">Keep<");
  });

  it("shows the API's message when the discard failed", () => {
    const html = render({ error: "This draft can no longer be discarded: a course may already exist, so nothing was deleted." });
    expect(html).toContain('role="alert"');
    expect(html).toContain("nothing was deleted");
  });
});

describe("canDiscard", () => {
  it("allows a draft that is new, OUTLINING or WRITING", () => {
    expect(canDiscard(undefined)).toBe(true);
    expect(canDiscard("OUTLINING")).toBe(true);
    expect(canDiscard("WRITING")).toBe(true);
  });
  it("hides the button from ASSEMBLING on, when a course may exist", () => {
    expect(canDiscard("ASSEMBLING")).toBe(false);
    expect(canDiscard("WRITING_ASSESSMENT")).toBe(false);
    expect(canDiscard("DONE")).toBe(false);
  });
});
