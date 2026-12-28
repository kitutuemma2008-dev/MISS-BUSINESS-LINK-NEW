import { neon } from "@neondatabase/serverless";

export default async (request) => {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  };

  const respond = (status, data) =>
    new Response(JSON.stringify(data), { status, headers });

  if (request.method !== "GET") {
    return respond(405, { error: "Method not allowed" });
  }

  if (!process.env.DATABASE_URL) {
    return respond(500, { error: "Service unavailable" });
  }

  try {
    const sql = neon(process.env.DATABASE_URL);

    const products = await sql`
      SELECT id, name, description, price_ugx, image_url
      FROM products
      WHERE active = TRUE
      ORDER BY id DESC
    `;

    return respond(200, { products });
  } catch (error) {
    console.error("Product loading failed:", error);
    return respond(500, { error: "Could not load products" });
  }
};
