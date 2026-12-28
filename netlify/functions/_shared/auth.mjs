import { createHmac, timingSafeEqual } from "node:crypto";

const COOKIE = "__Host-mbl_admin";
const SESSION_DURATION = 8 * 60 * 60 * 1000;

function getSecret() {
  const secret = process.env.ADMIN_SESSION_SECRET;

  if (typeof secret !== "string" || Buffer.byteLength(secret) < 32) {
    throw new Error("Invalid session secret configuration");
  }

  return secret;
}

function signature(value) {
  return createHmac("sha256", getSecret())
    .update(value)
    .digest("base64url");
}

export function createSession(username) {
  if (typeof username !== "string" || !username.trim()) {
    throw new Error("Invalid session username");
  }

  const payload = Buffer.from(JSON.stringify({
    username,
    expires: Date.now() + SESSION_DURATION
  })).toString("base64url");

  return `${payload}.${signature(payload)}`;
}

export function verifySession(request) {
  try {
    const cookies = request.headers.get("cookie") || "";

    const token = cookies.split(";")
      .map(v => v.trim())
      .find(v => v.startsWith(COOKIE + "="))
      ?.slice(COOKIE.length + 1);

    if (!token || token.length > 2048) return null;

    const parts = token.split(".");
    if (parts.length !== 2) return null;

    const [payload, supplied] = parts;

    if (!/^[A-Za-z0-9_-]+$/.test(payload) ||
        !/^[A-Za-z0-9_-]+$/.test(supplied)) return null;

    const expected = signature(payload);
    const a = Buffer.from(supplied);
    const b = Buffer.from(expected);

    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

    const session = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    );

    if (
      typeof session.username !== "string" ||
      !session.username.trim() ||
      !Number.isSafeInteger(session.expires) ||
      session.expires <= Date.now()
    ) return null;

    return session;
  } catch {
    return null;
  }
}

export function sessionCookie(token) {
  return `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800`;
}
