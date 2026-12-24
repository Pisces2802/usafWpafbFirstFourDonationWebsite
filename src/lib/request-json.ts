import "server-only";

/**
 * The largest body a public endpoint reads. The biggest legitimate one is a contact message
 * (4,000 characters, up to four bytes each) plus a Turnstile token.
 */
export const MAX_JSON_BYTES = 32 * 1024;

/**
 * Reads a request's JSON body, or null when it's missing, malformed or larger than `maxBytes`.
 * Reading stops as soon as the limit is passed, so an oversized body is never held in memory or
 * parsed, whatever its `Content-Length` claims.
 */
export const readJsonBody = async (
  request: Request,
  maxBytes = MAX_JSON_BYTES,
): Promise<unknown> => {
  if (Number(request.headers.get("content-length")) > maxBytes || !request.body) return null;

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
};
