import { describe, expect, it } from "vitest";

// U2.7.3: the cache policy in web/public/_headers. Cloudflare Pages applies these rules by path,
// so the test reads the file and checks each rule the plan depends on.
import raw from "../../../public/_headers?raw";

function rules(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let current = "";
  for (const line of raw.split("\n")) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (!line.startsWith(" ") && !line.startsWith("\t")) {
      current = line.trim();
      out.set(current, []);
    } else {
      out.get(current)?.push(line.trim());
    }
  }
  return out;
}

const r = rules();
const cacheFor = (path: string) => (r.get(path) ?? []).find((h) => h.startsWith("Cache-Control:")) ?? "";

describe("web/public/_headers (U2.7.3)", () => {
  it("hashed build assets are cached for a year and marked immutable", () => {
    expect(cacheFor("/assets/*")).toMatch(/max-age=31536000/);
    expect(cacheFor("/assets/*")).toMatch(/immutable/);
  });

  it("the HTML always revalidates, so a new deploy is seen at once", () => {
    expect(cacheFor("/index.html")).toBe("Cache-Control: no-cache");
    expect(cacheFor("/")).toBe("Cache-Control: no-cache");
  });

  it("files with stable names (backgrounds) are not cached for long", () => {
    const max = Number(/max-age=(\d+)/.exec(cacheFor("/bg/*"))?.[1] ?? "0");
    expect(max).toBeGreaterThan(0);
    expect(max).toBeLessThanOrEqual(86400);
  });

  it("every response is sent with nosniff", () => {
    expect(r.get("/*") ?? []).toContain("X-Content-Type-Options: nosniff");
  });
});
