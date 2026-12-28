import { neon } from "@neondatabase/serverless";
import { verifySession } from "./_shared/auth.mjs";

const MAX_BODY = 8 * 1024;

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

const respond = (status, data) =>
  new Response(JSON.stringify(data), { status, headers });

async function readBody(request) {
  const length = Number(request.headers.get("content-length") || 0);

  if (length > MAX_BODY) {
    return { error: 413 };
  }

  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return { error: 415 };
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
          return { error: 413 };
        }

        raw += decoder.decode(value, { stream: true });
      }

      raw += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  }

  try {
    const body = JSON.parse(raw);

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { error: 400 };
    }

    return { body };
  } catch {
    return { error: 400 };
  }
}

export default async (request) => {
  if (!["GET", "PATCH"].includes(request.method)) {
    return respond(405, { error: "Method not allowed" });
  }

  if (!verifySession(request)) {
    return respond(401, { error: "Authentication required" });
  }

  if (request.method === "PATCH") {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host");

    try {
      if (!origin || !host || new URL(origin).host !== host) {
        return respond(403, { error: "Request not allowed" });
      }
    } catch {
      return respond(403, { error: "Request not allowed" });
    }
  }

  if (!process.env.DATABASE_URL) {
    return respond(503, { error: "Service unavailable" });
  }

  try {
    const sql = neon(process.env.DATABASE_URL);

    if (request.method === "GET") {
      const orders = await sql`
        SELECT id, customer_name, phone, location,
               items, total_ugx, status, created_at
        FROM orders
        ORDER BY created_at DESC NULLS LAST, id DESC
        LIMIT 200
      `;

      return respond(200, { orders });
    }

    const result = await readBody(request);

    if (result.error) {
      const messages = {
        400: "Invalid JSON or input.",
        413: "Request too large.",
        415: "JSON content type required."
      };

      return respond(result.error, {
        error: messages[result.error]
      });
    }

    const body = result.body;

    if (
      !Number.isSafeInteger(body.id) ||
      body.id < 1
    ) {
      return respond(400, { error: "Invalid order ID." });
    }

    const allowed = [
      "pending",
      "confirmed",
      "processing",
      "completed",
      "cancelled"
    ];

    if (
      typeof body.status !== "string" ||
      !allowed.includes(body.status)
    ) {
      return respond(400, { error: "Invalid order status." });
    }

    const updated = await sql`
      UPDATE orders
      SET status = ${body.status}
      WHERE id = ${body.id}
      RETURNING id, status
    `;

    if (!updated.length) {
      return respond(404, { error: "Order not found." });
    }

    return respond(200, {
      message: "Order status updated.",
      order: updated[0]
    });

  } catch {
    return respond(500, { error: "Could not process orders." });
  }
};
