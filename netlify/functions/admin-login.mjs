import { neon } from "@neondatabase/serverless";
import bcrypt from "bcryptjs";
import { createHmac } from "node:crypto";
import { createSession, sessionCookie } from "./_shared/auth.mjs";

const MAX_BODY = 16 * 1024;

const respond = (status, data, extra = {}) => new Response(
  JSON.stringify(data),
  {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra
    }
  }
);

export default async (request) => {
  if (request.method !== "POST") {
    return respond(405, { error: "Method not allowed" });
  }

  try {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host");

    try {
      if (!origin || !host || new URL(origin).host !== host) {
        return respond(403, { error: "Invalid origin" });
      }
    } catch {
      return respond(403, { error: "Invalid origin" });
    }

    const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") {
      return respond(415, { error: "JSON required" });
    }

    const declaredLength = Number(request.headers.get("content-length") || 0);

    if (declaredLength > MAX_BODY) {
      return respond(413, { error: "Request too large" });
    }

    let raw = "";

    if (request.body) {
      const reader = request.body.getReader();
      const decoder = new TextDecoder();
      let total = 0;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          total += value.byteLength;

          if (total > MAX_BODY) {
            await reader.cancel();
            return respond(413, { error: "Request too large" });
          }

          raw += decoder.decode(value, { stream: true });
        }

        raw += decoder.decode();
      } finally {
        reader.releaseLock();
      }
    }

    let body;

    try {
      body = JSON.parse(raw);
    } catch {
      return respond(400, { error: "Invalid JSON" });
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return respond(400, { error: "Invalid input" });
    }

    const username = typeof body.username === "string"
      ? body.username.trim()
      : "";
    const password = body.password;

    if (
      !username ||
      typeof password !== "string" ||
      username.length > 100 ||
      password.length > 200
    ) {
      return respond(400, { error: "Invalid input" });
    }

    if (
      !process.env.DATABASE_URL ||
      !process.env.ADMIN_SESSION_SECRET ||
      Buffer.byteLength(process.env.ADMIN_SESSION_SECRET) < 32
    ) {
      return respond(503, { error: "Login service unavailable" });
    }

    const ip = request.headers.get("x-nf-client-connection-ip") || "unknown";

    const bucket = createHmac(
      "sha256",
      process.env.ADMIN_SESSION_SECRET
    )
      .update(`${ip}:${username.toLowerCase()}`)
      .digest("hex");

    const sql = neon(process.env.DATABASE_URL);

    const attempts = await sql`
      INSERT INTO login_attempts
        (bucket_hash, window_started_at, attempts)
      VALUES
        (${bucket}, NOW(), 1)
      ON CONFLICT (bucket_hash)
      DO UPDATE SET
        window_started_at = CASE
          WHEN login_attempts.window_started_at
            <= NOW() - INTERVAL '15 minutes'
          THEN NOW()
          ELSE login_attempts.window_started_at
        END,
        attempts = CASE
          WHEN login_attempts.window_started_at
            <= NOW() - INTERVAL '15 minutes'
          THEN 1
          ELSE login_attempts.attempts + 1
        END
      RETURNING attempts, window_started_at
    `;

    if (Number(attempts[0].attempts) > 5) {
      const started = new Date(
        attempts[0].window_started_at
      ).getTime();

      const retryAfter = Math.max(
        1,
        Math.ceil(
          (started + 15 * 60 * 1000 - Date.now()) / 1000
        )
      );

      return respond(
        429,
        { error: "Too many login attempts. Try again later." },
        { "Retry-After": String(retryAfter) }
      );
    }

    const admins = await sql`
      SELECT username, password_hash
      FROM admins
      WHERE username = ${username}
      LIMIT 1
    `;

    if (
      !admins.length ||
      !(await bcrypt.compare(password, admins[0].password_hash))
    ) {
      return respond(401, {
        error: "Invalid username or password"
      });
    }

    await sql`
      DELETE FROM login_attempts
      WHERE bucket_hash = ${bucket}
    `;

    const token = createSession(admins[0].username);

    return respond(
      200,
      { success: true },
      { "Set-Cookie": sessionCookie(token) }
    );

  } catch (error) {
    console.error("Admin login service error:", error.message);
    return respond(500, { error: "Login service unavailable" });
  }
};
