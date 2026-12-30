import { neon } from "@neondatabase/serverless";
import { verifySession } from "./_shared/auth.mjs";

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

const respond = (status, data) =>
  new Response(JSON.stringify(data), { status, headers });

export default async (request) => {
  if (request.method !== "GET") {
    return respond(405, { error: "Method not allowed" });
  }

  if (!verifySession(request)) {
    return respond(401, { error: "Admin login required" });
  }

  let id;

  try {
    const url = new URL(request.url);
    id = url.searchParams.get("id");

    if (
      typeof id !== "string" ||
      !/^[1-9][0-9]{0,18}$/.test(id) ||
      BigInt(id) > 9223372036854775807n
    ) {
      return respond(400, { error: "Invalid receipt number" });
    }
  } catch {
    return respond(400, { error: "Invalid receipt number" });
  }

  if (!process.env.DATABASE_URL) {
    return respond(503, { error: "Receipt service unavailable" });
  }

  try {
    const sql = neon(process.env.DATABASE_URL);
    const rows = await sql`
      SELECT id, customer_name, phone, items, total_ugx, created_at
      FROM sales
      WHERE id = ${id}::bigint
      LIMIT 1
    `;

    if (!rows.length) {
      return respond(404, { error: "Saved receipt not found" });
    }

    const row = rows[0];

    return respond(200, {
      success: true,
      sale: {
        id: row.id,
        customer_name: row.customer_name,
        phone: row.phone,
        items: row.items,
        total_ugx: row.total_ugx,
        created_at: row.created_at
      }
    });
  } catch {
    return respond(503, {
      error: "Receipt service temporarily unavailable. Please try again."
    });
  }
};
