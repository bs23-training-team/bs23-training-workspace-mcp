import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("LeaderboardPanel ranking list", () => {
  const source = readFileSync("src/features/engagement/components/leaderboard-panel.tsx", "utf8");

  it("the scrolling ranking list is a plain labelled list: no tab stop on a non-interactive element", () => {
    expect(source).toContain('<ol aria-label="Ranking"');
    expect(source).not.toContain("tabIndex");
  });

  it("the list still scrolls after about five rows", () => {
    expect(source).toMatch(/<ol aria-label="Ranking" className="max-h-72 [^"]*overflow-y-auto/);
  });
});
