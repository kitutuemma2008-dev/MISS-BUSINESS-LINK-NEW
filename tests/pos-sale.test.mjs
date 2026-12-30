import test from "node:test";
import assert from "node:assert/strict";
import posSale from "../netlify/functions/pos-sale.mjs";
import { createSession } from "../netlify/functions/_shared/auth.mjs";

process.env.ADMIN_SESSION_SECRET =
  "local-only-test-secret-for-pos-sale-123456789";

process.env.DATABASE_URL = "postgres://not-used-in-validation-tests";

const token = createSession("pos-test-admin");

const validBody = {
  idempotency_key: "a9f5c4e2-7b31-4a6d-8c20-123456789abc",
  customer_name: "Test Customer",
  phone: "0700000000",
  items: [
    { product_id: 1, quantity: 2 }
  ]
};

function makeRequest({
  method = "POST",
  authenticated = true,
  origin = "https://example.com",
  contentType = "application/json",
  body = validBody
} = {}) {
  const headers = {
    host: "example.com",
    "content-type": contentType
  };

  if (authenticated) {
    headers.cookie = `__Host-mbl_admin=${token}`;
  }

  if (origin !== null) {
    headers.origin = origin;
  }

  return new Request("https://example.com/.netlify/functions/pos-sale", {
    method,
    headers,
    ...(method === "POST"
      ? { body: typeof body === "string" ? body : JSON.stringify(body) }
      : {})
  });
}

test("POS endpoint rejects unsupported methods", async () => {
  const response = await posSale(makeRequest({ method: "GET" }));
  assert.equal(response.status, 405);
});

test("POS endpoint rejects unauthenticated requests", async () => {
  const response = await posSale(makeRequest({ authenticated: false }));
  assert.equal(response.status, 401);
});

test("POS endpoint rejects a missing origin", async () => {
  const response = await posSale(makeRequest({ origin: null }));
  assert.equal(response.status, 403);
});

test("POS endpoint rejects a foreign origin", async () => {
  const response = await posSale(
    makeRequest({ origin: "https://attacker.example" })
  );
  assert.equal(response.status, 403);
});

test("POS endpoint refuses database access when configuration is missing", async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "";

  try {
    const response = await posSale(makeRequest());
    assert.equal(response.status, 503);
  } finally {
    process.env.DATABASE_URL = previous;
  }
});

test("POS endpoint rejects non-JSON content", async () => {
  const response = await posSale(
    makeRequest({ contentType: "text/plain", body: "hello" })
  );
  assert.equal(response.status, 415);
});

test("POS endpoint rejects malformed JSON", async () => {
  const response = await posSale(makeRequest({ body: "{" }));
  assert.equal(response.status, 400);
});

test("POS endpoint rejects an invalid sale reference", async () => {
  const response = await posSale(makeRequest({
    body: { ...validBody, idempotency_key: "not-a-uuid" }
  }));
  assert.equal(response.status, 400);
});

test("POS endpoint rejects a missing customer name", async () => {
  const response = await posSale(makeRequest({
    body: { ...validBody, customer_name: " " }
  }));
  assert.equal(response.status, 400);
});

test("POS endpoint rejects an invalid phone value", async () => {
  const response = await posSale(makeRequest({
    body: { ...validBody, phone: 700000000 }
  }));
  assert.equal(response.status, 400);
});

test("POS endpoint rejects an empty cart", async () => {
  const response = await posSale(makeRequest({
    body: { ...validBody, items: [] }
  }));
  assert.equal(response.status, 400);
});

test("POS endpoint rejects more than 20 cart entries", async () => {
  const items = Array.from(
    { length: 21 },
    () => ({ product_id: 1, quantity: 1 })
  );

  const response = await posSale(makeRequest({
    body: { ...validBody, items }
  }));
  assert.equal(response.status, 400);
});

test("POS endpoint rejects invalid product IDs", async () => {
  const response = await posSale(makeRequest({
    body: {
      ...validBody,
      items: [{ product_id: 0, quantity: 1 }]
    }
  }));
  assert.equal(response.status, 400);
});

test("POS endpoint rejects invalid quantities", async () => {
  const response = await posSale(makeRequest({
    body: {
      ...validBody,
      items: [{ product_id: 1, quantity: 0 }]
    }
  }));
  assert.equal(response.status, 400);
});

test("POS endpoint rejects quantities above 1000", async () => {
  const response = await posSale(makeRequest({
    body: {
      ...validBody,
      items: [{ product_id: 1, quantity: 1001 }]
    }
  }));
  assert.equal(response.status, 400);
});

test("POS endpoint rejects requests larger than 16 KB", async () => {
  const response = await posSale(makeRequest({
    body: " ".repeat(17 * 1024)
  }));
  assert.equal(response.status, 413);
});
