import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import publicProducts from "../netlify/functions/public-products.mjs";

process.env.DATABASE_URL = "";

const makeRequest = (method = "GET") =>
  new Request("https://example.com/.netlify/functions/public-products", {
    method
  });

test("rejects unsupported methods", async () => {
  const response = await publicProducts(makeRequest("POST"));
  assert.equal(response.status, 405);
});

test("returns a safe error when database configuration is missing", async () => {
  const response = await publicProducts(makeRequest("GET"));
  assert.equal(response.status, 500);

  const data = await response.json();
  assert.deepEqual(data, { error: "Service unavailable" });
});

test("sets secure response headers", async () => {
  const response = await publicProducts(makeRequest("GET"));

  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.match(response.headers.get("Content-Type"), /application\/json/i);
});

test("SQL selects only approved public product fields", () => {
  const source = readFileSync(
    new URL("../netlify/functions/public-products.mjs", import.meta.url),
    "utf8"
  );

  const match = source.match(/const products = await sql`([\s\S]*?)`;/);
  assert.ok(match, "Expected a product SELECT query");

  const query = match[1].replace(/\s+/g, " ").trim();

  assert.match(
    query,
    /^SELECT id, name, description, price_ugx, image_url FROM products WHERE active = TRUE ORDER BY id DESC$/i
  );

  assert.doesNotMatch(
    query,
    /\b(buying_price|cost_price|stock_cost|profit|margin|internal_metrics)\b/i
  );
});
