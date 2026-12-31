import { afterEach, describe, expect, it, vi } from "vitest";

const destinationFor = async (origin: string | undefined) => {
  vi.resetModules();
  if (origin === undefined) vi.stubEnv("API_ORIGIN", undefined as unknown as string);
  else vi.stubEnv("API_ORIGIN", origin);
  const { default: config } = await import("../../next.config");
  const rules = (await config.rewrites?.()) as { source: string; destination: string }[];
  return rules[0]?.destination;
};

describe("next.config API_ORIGIN", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("drops the slashes at the end of API_ORIGIN in the /api rewrite", async () => {
    expect(await destinationFor("https://api.example.test///")).toBe("https://api.example.test/:path*");
    expect(await destinationFor("https://api.example.test")).toBe("https://api.example.test/:path*");
  });

  it("falls back to the local API", async () => {
    expect(await destinationFor(undefined)).toMatch(/^http:\/\/(localhost:4000)\/:path\*$/);
  });
});
