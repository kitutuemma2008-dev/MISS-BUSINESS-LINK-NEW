import { neon } from "@neondatabase/serverless";

const respond = (status, data) => new Response(
  JSON.stringify(data),
  {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  }
);

const MAX_BODY_BYTES = 32 * 1024;

export default async (request) => {
  if (request.method !== "POST") {
    return respond(405, { error: "Method not allowed" });
  }

  const origin = request.headers.get("origin");

  if (!origin) {
    return respond(403, { error: "Request not allowed" });
  }

  try {
    if (new URL(origin).host !== new URL(request.url).host) {
      return respond(403, { error: "Request not allowed" });
    }
  } catch {
    return respond(403, { error: "Request not allowed" });
  }

  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return respond(415, { error: "JSON requests only." });
  }

  const contentLength = Number(request.headers.get("content-length") || 0);

  if (contentLength > MAX_BODY_BYTES) {
    return respond(413, { error: "Order request is too large." });
  }

  if (!process.env.DATABASE_URL) {
    return respond(500, { error: "Service unavailable" });
  }

  try {
    const rawBody = await request.text();

    if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
      return respond(413, { error: "Order request is too large." });
    }

    let body;

    try {
      body = JSON.parse(rawBody);
    } catch {
      return respond(400, { error: "Invalid order data." });
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return respond(400, { error: "Invalid order data." });
    }

    const customerName = typeof body.customer_name === "string"
      ? body.customer_name.trim()
      : "";

    const phone = typeof body.phone === "string"
      ? body.phone.trim()
      : "";

    const location = typeof body.location === "string"
      ? body.location.trim()
      : "";

    const requestedItems = body.items;

    if (customerName.length < 2 || customerName.length > 100) {
      return respond(400, { error: "Enter a valid customer name." });
    }

    if (!/^[0-9+()\s.-]{9,25}$/.test(phone)) {
      return respond(400, { error: "Enter a valid phone number." });
    }

    const digits = phone.replace(/\D/g, "");

    if (digits.length < 9 || digits.length > 15) {
      return respond(400, { error: "Enter a valid phone number." });
    }

    if (location.length > 200) {
      return respond(400, { error: "Location is too long." });
    }

    if (
      !Array.isArray(requestedItems) ||
      requestedItems.length < 1 ||
      requestedItems.length > 20
    ) {
      return respond(400, { error: "Your cart is empty or invalid." });
    }

    const quantities = new Map();

    for (const item of requestedItems) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return respond(400, { error: "Invalid cart item." });
      }

      const id = Number(item.product_id);
      const quantity = Number(item.quantity);

      if (
        !Number.isSafeInteger(id) || id < 1 ||
        !Number.isSafeInteger(quantity) || quantity < 1 ||
        quantity > 1000
      ) {
        return respond(400, { error: "Invalid product or quantity." });
      }

      quantities.set(id, (quantities.get(id) || 0) + quantity);

      if (quantities.get(id) > 1000) {
        return respond(400, { error: "Quantity is too large." });
      }
    }

    const sql = neon(process.env.DATABASE_URL);
    const ids = [...quantities.keys()];

    const products = await sql`
      SELECT id, name, price_ugx
      FROM products
      WHERE active = TRUE AND id = ANY(${ids})
    `;

    if (products.length !== ids.length) {
      return respond(400, {
        error: "One or more products are unavailable. Refresh the catalogue."
      });
    }

    const productMap = new Map(
      products.map(product => [String(product.id), product])
    );

    let total = 0;

    const orderItems = [];

    for (const id of ids) {
      const product = productMap.get(String(id));
      const quantity = quantities.get(id);
      const unitPrice = Number(product.price_ugx);
      const lineTotal = unitPrice * quantity;

      if (
        !Number.isSafeInteger(unitPrice) ||
        unitPrice < 0 ||
        !Number.isSafeInteger(lineTotal) ||
        lineTotal < 0
      ) {
        return respond(400, { error: "Invalid product price." });
      }

      total += lineTotal;

      if (!Number.isSafeInteger(total)) {
        return respond(400, { error: "Invalid order total." });
      }

      orderItems.push({
        product_id: id,
        name: product.name,
        quantity,
        unit_price_ugx: unitPrice,
        subtotal_ugx: lineTotal
      });
    }

    if (total < 1) {
      return respond(400, { error: "Invalid order total." });
    }

    const saved = await sql`
      INSERT INTO orders
        (customer_name, phone, location, items, total_ugx, status)
      VALUES
        (
          ${customerName},
          ${phone},
          ${location || null},
          ${JSON.stringify(orderItems)}::jsonb,
          ${total},
          'pending'
        )
      RETURNING id, total_ugx, status, created_at
    `;

    return respond(201, {
      message: "Your order has been received.",
      order: saved[0]
    });

  } catch {
    console.error("Order submission failed.");

    return respond(500, {
      error: "We could not submit your order. Please try again."
    });
  }
};
