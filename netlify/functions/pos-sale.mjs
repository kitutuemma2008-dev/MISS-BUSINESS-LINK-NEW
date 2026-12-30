import { neon } from "@neondatabase/serverless";
import { verifySession } from "./_shared/auth.mjs";

const MAX_BODY = 16 * 1024;

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

const respond = (status, data) =>
  new Response(JSON.stringify(data), { status, headers });

async function readJson(request) {
  const declaredLength = request.headers.get("content-length");

  if (declaredLength !== null) {
    const length = Number(declaredLength);
    if (!Number.isSafeInteger(length) || length < 0) {
      return { error: 400 };
    }
    if (length > MAX_BODY) return { error: 413 };
  }

  const contentType = request.headers.get("content-type")
    ?.split(";")[0].trim().toLowerCase();

  if (contentType !== "application/json") return { error: 415 };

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
    } catch {
      return { error: 400 };
    } finally {
      reader.releaseLock();
    }
  }

  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { error: 400 };
    }
    return { data };
  } catch {
    return { error: 400 };
  }
}

function validPositiveInteger(value, maximum) {
  if (
    typeof value !== "number" &&
    !(typeof value === "string" && /^\d+$/.test(value))
  ) return false;

  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 && number <= maximum;
}

function validOrigin(request) {
  try {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host");
    if (!origin || !host) return false;

    const url = new URL(origin);
    return (
      url.host === host &&
      ["https:", "http:"].includes(url.protocol)
    );
  } catch {
    return false;
  }
}

export default async (request) => {
  if (request.method !== "POST") {
    return respond(405, { error: "Method not allowed" });
  }

  if (!verifySession(request)) {
    return respond(401, { error: "Admin login required" });
  }

  if (!validOrigin(request)) {
    return respond(403, { error: "Invalid origin" });
  }

  if (!process.env.DATABASE_URL) {
    return respond(503, { error: "POS service unavailable" });
  }

  const parsed = await readJson(request);

  if (parsed.error) {
    const messages = {
      400: "Invalid JSON or request",
      413: "Request too large",
      415: "JSON content type required"
    };
    return respond(parsed.error, { error: messages[parsed.error] });
  }

  const data = parsed.data;

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (
    typeof data.idempotency_key !== "string" ||
    !uuidPattern.test(data.idempotency_key)
  ) {
    return respond(400, { error: "Invalid sale reference" });
  }

  if (
    typeof data.customer_name !== "string" ||
    data.customer_name.trim().length < 2 ||
    data.customer_name.trim().length > 200
  ) {
    return respond(400, { error: "Enter a valid customer name" });
  }

  const phone = data.phone ?? "";

  if (typeof phone !== "string" || phone.trim().length > 30) {
    return respond(400, { error: "Invalid phone number" });
  }

  if (
    !Array.isArray(data.items) ||
    data.items.length < 1 ||
    data.items.length > 20
  ) {
    return respond(400, { error: "Add between 1 and 20 products" });
  }

  const items = [];

  for (const item of data.items) {
    if (
      !item ||
      typeof item !== "object" ||
      Array.isArray(item) ||
      !validPositiveInteger(item.product_id, Number.MAX_SAFE_INTEGER) ||
      !validPositiveInteger(item.quantity, 1000)
    ) {
      return respond(400, { error: "Invalid product or quantity" });
    }

    items.push({
      product_id: Number(item.product_id),
      quantity: Number(item.quantity)
    });
  }

  try {
    const sql = neon(process.env.DATABASE_URL);

    const result = await sql`
      SELECT *
      FROM complete_pos_sale(
        ${data.idempotency_key}::uuid,
        ${data.customer_name.trim()},
        ${phone.trim()},
        ${JSON.stringify(items)}::jsonb
      )
    `;

    if (!result.length) {
      return respond(500, { error: "Sale could not be completed" });
    }

    const row = result[0];

    return respond(row.duplicate ? 200 : 201, {
      success: true,
      duplicate: row.duplicate,
      sale: {
        id: row.sale_id,
        customer_name: row.customer_name,
        phone: row.phone,
        items: row.items,
        total_ugx: row.total_ugx,
        created_at: row.created_at
      }
    });
  } catch (error) {
    const code = typeof error?.code === "string" ? error.code : "";

    if (code === "P0001") {
      return respond(409, {
        error: "Sale could not be completed. Check product availability and stock."
      });
    }

    return respond(503, {
      error: "POS service temporarily unavailable. Please try again."
    });
  }
};
