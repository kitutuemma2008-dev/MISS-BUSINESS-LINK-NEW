import { neon } from "@neondatabase/serverless";
import { verifySession } from "./_shared/auth.mjs";

const MAX_BODY = 16 * 1024;
const MAX_VALUE = 1000000000;

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

const respond = (status, data) =>
  new Response(JSON.stringify(data), { status, headers });

const validId = value => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (!/^[1-9]\d*$/.test(String(value))) return null;

  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
};

const validInteger = value =>
  (typeof value === "number" ||
    (typeof value === "string" && /^\d+$/.test(value))) &&
  Number.isSafeInteger(Number(value)) &&
  Number(value) >= 0 &&
  Number(value) <= MAX_VALUE;

async function readJson(request) {
  const declaredLength = request.headers.get("content-length");

  if (declaredLength !== null) {
    const length = Number(declaredLength);

    if (!Number.isSafeInteger(length) || length < 0) {
      return { error: 400 };
    }

    if (length > MAX_BODY) {
      return { error: 413 };
    }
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

function getStorageEndpoint() {
  const value = process.env.AWS_ENDPOINT_URL_S3;

  if (!value) return null;

  try {
    const url = new URL(value.replace(/\/+$/, ""));

    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      return null;
    }

    return url;
  } catch {
    return null;
  }
}

function validImageUrl(value, endpoint) {
  if (!value) return true;
  if (!endpoint || typeof value !== "string") return false;

  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      url.host === endpoint.host &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      /^\/product-images\/products\/[a-f0-9-]+\.(jpg|png|webp)$/i.test(url.pathname)
    );
  } catch {
    return false;
  }
}

export default async (request) => {
  const method = request.method;

  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    return respond(405, { error: "Method not allowed" });
  }

  if (!verifySession(request)) {
    return respond(401, { error: "Admin login required" });
  }

  if (method !== "GET") {
    try {
      const origin = request.headers.get("origin");
      const host = request.headers.get("host");

      if (!origin || !host) {
        return respond(403, { error: "Invalid origin" });
      }

      const originUrl = new URL(origin);

      if (
        originUrl.host !== host ||
        !["https:", "http:"].includes(originUrl.protocol)
      ) {
        return respond(403, { error: "Invalid origin" });
      }
    } catch {
      return respond(403, { error: "Invalid origin" });
    }
  }

  if (!process.env.DATABASE_URL) {
    return respond(503, { error: "Product service unavailable" });
  }

  try {
    const sql = neon(process.env.DATABASE_URL);

    if (method === "GET") {
      const products = await sql`
        SELECT id, name, description, buying_price_ugx, price_ugx,
               stock_quantity, image_url, active
        FROM products
        ORDER BY id DESC
      `;

      return respond(200, { products });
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

    if (method === "PATCH") {
      const id = validId(data.id);

      if (!id || typeof data.active !== "boolean") {
        return respond(400, { error: "Invalid product status" });
      }

      const result = await sql`
        UPDATE products
        SET active = ${data.active}, updated_at = NOW()
        WHERE id = ${id}
        RETURNING id, active
      `;

      if (!result.length) {
        return respond(404, { error: "Product not found" });
      }

      return respond(200, { product: result[0] });
    }

    if (method === "DELETE") {
      const id = validId(data.id);

      if (!id) {
        return respond(400, { error: "Invalid product ID" });
      }

      const result = await sql`
        UPDATE products
        SET active = FALSE, updated_at = NOW()
        WHERE id = ${id}
        RETURNING id
      `;

      if (!result.length) {
        return respond(404, { error: "Product not found" });
      }

      return respond(200, { success: true });
    }

    const name = data.name;
    const description = data.description ?? "";
    const imageUrl = data.image_url ?? "";
    const buyingPrice = data.buying_price_ugx;
    const price = data.price_ugx;
    const stock = data.stock_quantity ?? 0;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.trim().length > 200 ||
      typeof description !== "string" ||
      description.length > 3000 ||
      !validInteger(buyingPrice) ||
      !validInteger(price) ||
      !validInteger(stock) ||
      typeof imageUrl !== "string" ||
      imageUrl.length > 2000
    ) {
      return respond(400, { error: "Invalid product details" });
    }

    const endpoint = getStorageEndpoint();

    if (!validImageUrl(imageUrl, endpoint)) {
      return respond(400, {
        error: "Image must be uploaded to the approved product storage"
      });
    }

    let editId = null;

    if (method === "PUT") {
      editId = validId(data.id);

      if (!editId) {
        return respond(400, { error: "Invalid product ID" });
      }
    }

    const normalizedName = name.trim()
      .replace(/\s+/g, " ")
      .toLowerCase();

    const duplicate = method === "PUT"
      ? await sql`
          SELECT id, name FROM products
          WHERE regexp_replace(lower(trim(name)), '[[:space:]]+', ' ', 'g') = ${normalizedName}
          AND id <> ${editId}
          LIMIT 1
        `
      : await sql`
          SELECT id, name FROM products
          WHERE regexp_replace(lower(trim(name)), '[[:space:]]+', ' ', 'g') = ${normalizedName}
          LIMIT 1
        `;

    if (duplicate.length) {
      return respond(409, {
        error: `This product already exists: ${duplicate[0].name}. Edit the existing product instead.`
      });
    }

    if (method === "POST") {
      const result = await sql`
        INSERT INTO products
          (name, description, buying_price_ugx, price_ugx,
           stock_quantity, image_url)
        VALUES
          (${name.trim()}, ${description.trim()}, ${Number(buyingPrice)},
           ${Number(price)}, ${Number(stock)}, ${imageUrl})
        RETURNING id, name, description, buying_price_ugx, price_ugx,
                  stock_quantity, image_url, active
      `;

      return respond(201, { product: result[0] });
    }

    const result = await sql`
      UPDATE products
      SET name = ${name.trim()},
          description = ${description.trim()},
          buying_price_ugx = ${Number(buyingPrice)},
          price_ugx = ${Number(price)},
          stock_quantity = ${Number(stock)},
          image_url = ${imageUrl},
          updated_at = NOW()
      WHERE id = ${editId}
      RETURNING id, name, description, buying_price_ugx, price_ugx,
                stock_quantity, image_url, active
    `;

    if (!result.length) {
      return respond(404, { error: "Product not found" });
    }

    return respond(200, { product: result[0] });

  } catch (error) {
    console.error("Product API error:", error.message);
    return respond(500, { error: "Product service unavailable" });
  }
};
