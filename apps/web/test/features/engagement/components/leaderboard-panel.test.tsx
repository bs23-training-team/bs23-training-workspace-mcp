import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("LeaderboardPanel ranking list", () => {
  const source = readFileSync("src/features/engagement/components/leaderboard-panel.tsx", "utf8");

  it("the scrolling list is keyboard focusable (tabIndex 0) so keyboard users can scroll it in every browser", () => {
    expect(source).toContain("tabIndex={0}");
    expect(source).toMatch(/<ol [^>]*tabIndex=\{0\}/);
  });

  it("the scrolling list is labelled Leaderboard", () => {
    expect(source).toContain('<ol aria-label="Leaderboard"');
  });

  it("the list still scrolls after about five rows", () => {
    expect(source).toMatch(/<ol aria-label="Leaderboard" tabIndex=\{0\} className="max-h-72 [^"]*overflow-y-auto/);
  });
});
