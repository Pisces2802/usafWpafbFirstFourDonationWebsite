import { describe, expect, it } from "vitest";

import { getClientIp } from "@/lib/rate-limit";
import { readJsonBody } from "@/lib/request-json";

const post = (body: BodyInit | null, headers?: HeadersInit) =>
  new Request("https://example.org/api/contact", { method: "POST", body, headers });

describe("readJsonBody", () => {
  it("parses a JSON body", async () => {
    expect(await readJsonBody(post(JSON.stringify({ a: 1 })))).toEqual({ a: 1 });
  });

  it("returns null for a missing or malformed body", async () => {
    expect(await readJsonBody(post(null))).toBeNull();
    expect(await readJsonBody(post("{not json"))).toBeNull();
  });

  it("refuses a body over the limit, even when Content-Length understates it", async () => {
    const big = JSON.stringify({ text: "x".repeat(200) });
    expect(await readJsonBody(post(big), 100)).toBeNull();

    const stream = new Blob([big]).stream();
    const request = new Request("https://example.org/api/contact", {
      method: "POST",
      body: stream,
      headers: { "content-length": "10" },
      // @ts-expect-error Node needs this for a streamed body; it isn't in the DOM types.
      duplex: "half",
    });
    expect(await readJsonBody(request, 100)).toBeNull();
  });
});

describe("getClientIp", () => {
  const ip = (headers: Record<string, string>) => getClientIp(new Headers(headers));

  it("takes the first forwarded address, then x-real-ip", () => {
    expect(ip({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" })).toBe("203.0.113.7");
    expect(ip({ "x-real-ip": "2001:DB8::1" })).toBe("2001:db8::1");
    expect(ip({})).toBeNull();
  });

  it("drops a port", () => {
    expect(ip({ "x-forwarded-for": "203.0.113.7:51234" })).toBe("203.0.113.7");
    expect(ip({ "x-forwarded-for": "[2001:db8::1]:443" })).toBe("2001:db8::1");
  });

  it("ignores values that aren't addresses", () => {
    expect(ip({ "x-forwarded-for": "<b>not an ip</b>" })).toBeNull();
    expect(ip({ "x-forwarded-for": "unknown", "x-real-ip": "198.51.100.4" })).toBe("198.51.100.4");
  });
});
