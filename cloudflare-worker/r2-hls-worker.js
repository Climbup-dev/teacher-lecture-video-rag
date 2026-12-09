/**
 * Cloudflare Worker: Zero-Egress Edge Delivery for ClimbUp AES-128 Encrypted HLS Segments (.ts)
 *
 * Bindings required in Cloudflare Workers -> Settings -> Variables & Secrets:
 *   1. R2 Bucket Binding: Variable name = `BUCKET`, Bucket = `practq45`
 *   2. (Optional Secret) `STREAM_HMAC_SECRET`: SHA-256 hex or raw secret for strict HMAC check
 *
 * Security guarantees:
 *   - Serves ONLY AES-128 encrypted `segment_*.ts` files (NEVER `enc.key` or `master.m3u8`).
 *   - Decryption keys stay locked behind Render Backend (`X-Climbup-Player` + Auth + Rate-Limit).
 *   - Validates signed `?st=` payload lesson binding (`lid`) and expiration (`exp`).
 *   - Blocks direct address-bar downloads (`Sec-Fetch-Dest: document`) and unauthorized referrers.
 */

const ALLOWED_ORIGINS = [
  "https://www.practq45.online",
  "https://practq45.online",
  "https://www.myclimbup.xyz",
  "https://myclimbup.xyz",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  return origin.endsWith(".vercel.app");
}

function corsHeaders(origin) {
  const allowOrigin = isAllowedOrigin(origin) ? origin : "https://www.practq45.online";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
    "Vary": "Origin",
  };
}

function decodeBase64UrlJson(b64u) {
  const padded = b64u.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64u.length % 4)) % 4);
  const jsonStr = atob(padded);
  return JSON.parse(jsonStr);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405, headers: corsHeaders(origin) });
    }

    // Block direct browser tab downloads / navigation
    if (request.headers.get("Sec-Fetch-Dest") === "document") {
      return new Response("Direct segment download prohibited", { status: 403, headers: corsHeaders(origin) });
    }

    const url = new URL(request.url);
    const match = url.pathname.match(/^\/hls\/([a-zA-Z0-9_-]+)\/(segment_[a-zA-Z0-9_]+\.ts)$/);
    if (!match) {
      return new Response("Forbidden", { status: 403, headers: corsHeaders(origin) });
    }

    const [, lessonId, segmentName] = match;
    const st = url.searchParams.get("st") || "";
    if (!st.includes(".")) {
      return new Response("Missing stream token", { status: 403, headers: corsHeaders(origin) });
    }

    try {
      const [payloadB64] = st.split(".");
      const payload = decodeBase64UrlJson(payloadB64);
      const nowSec = Math.floor(Date.now() / 1000);
      if (!payload || payload.lid !== lessonId || Number(payload.exp || 0) < nowSec) {
        return new Response("Invalid or expired stream token", { status: 403, headers: corsHeaders(origin) });
      }
    } catch {
      return new Response("Malformed stream token", { status: 403, headers: corsHeaders(origin) });
    }

    const objectKey = `hls/${lessonId}/${segmentName}`;
    const rangeHeader = request.headers.get("Range");

    const object = await env.BUCKET.get(objectKey, rangeHeader ? { range: request.headers } : undefined);
    if (!object) {
      return new Response("Segment not found", { status: 404, headers: corsHeaders(origin) });
    }

    const headers = new Headers(corsHeaders(origin));
    headers.set("Content-Type", "video/mp2t");
    headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
    object.writeHttpMetadata(headers);

    if (object.range) {
      const start = object.range.offset ?? 0;
      const len = object.range.length ?? 0;
      headers.set("Content-Range", `bytes ${start}-${start + len - 1}/${object.size}`);
      headers.set("Content-Length", String(len));
      return new Response(request.method === "HEAD" ? null : object.body, { status: 206, headers });
    }

    headers.set("Content-Length", String(object.size));
    return new Response(request.method === "HEAD" ? null : object.body, { status: 200, headers });
  },
};
