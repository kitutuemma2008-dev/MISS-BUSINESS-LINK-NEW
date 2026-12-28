import test from "node:test";
import assert from "node:assert/strict";
import order from "../netlify/functions/public-order.mjs";

process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";

const validOrder = {
  customer_name: "Test Customer",
  phone: "+256772642116",
  location: "Mbale",
  items: [{ product_id: 1, quantity: 2 }]
};

const makeRequest = (method = "POST", body = validOrder, headers = {}) =>
  new Request("https://example.com/.netlify/functions/public-order", {
    method,
    body: method === "GET" || method === "HEAD"
      ? undefined
      : typeof body === "string" ? body : JSON.stringify(body),
    headers: {
      origin: "https://example.com",
      "content-type": "application/json",
      ...headers
    }
  });

test("rejects unsupported methods", async () => {
  const response = await order(makeRequest("GET"));
  assert.equal(response.status, 405);
});

test("rejects missing origin", async () => {
  const response = await order(makeRequest("POST", validOrder, {
    origin: ""
  }));
  assert.equal(response.status, 403);
});

test("rejects foreign origin", async () => {
  const response = await order(makeRequest("POST", validOrder, {
    origin: "https://attacker.example"
  }));
  assert.equal(response.status, 403);
});

test("rejects invalid origin URLs", async () => {
  const response = await order(makeRequest("POST", validOrder, {
    origin: "not-a-valid-url"
  }));
  assert.equal(response.status, 403);
});

test("rejects incorrect content type", async () => {
  const response = await order(makeRequest("POST", validOrder, {
    "content-type": "text/plain"
  }));
  assert.equal(response.status, 415);
});

test("rejects JSONP content type", async () => {
  const response = await order(makeRequest("POST", validOrder, {
    "content-type": "application/jsonp"
  }));
  assert.equal(response.status, 415);
});

test("rejects malformed JSON", async () => {
  const response = await order(makeRequest("POST", "{invalid"));
  assert.equal(response.status, 400);
});

test("rejects arrays as request input", async () => {
  const response = await order(makeRequest("POST", []));
  assert.equal(response.status, 400);
});

test("rejects oversized declared requests", async () => {
  const response = await order(makeRequest("POST", "{}", {
    "content-length": "40000"
  }));
  assert.equal(response.status, 413);
});

test("rejects requests exceeding the actual body limit", async () => {
  const response = await order(makeRequest("POST", "x".repeat(33000)));
  assert.equal(response.status, 413);
});

test("rejects missing customer name", async () => {
  const response = await order(makeRequest("POST", {
    ...validOrder,
    customer_name: ""
  }));
  assert.equal(response.status, 400);
});

test("rejects invalid phone numbers", async () => {
  const response = await order(makeRequest("POST", {
    ...validOrder,
    phone: "abc"
  }));
  assert.equal(response.status, 400);
});

test("rejects an empty cart", async () => {
  const response = await order(makeRequest("POST", {
    ...validOrder,
    items: []
  }));
  assert.equal(response.status, 400);
});

test("rejects more than 20 cart entries", async () => {
  const response = await order(makeRequest("POST", {
    ...validOrder,
    items: Array.from({ length: 21 }, () => ({
      product_id: 1,
      quantity: 1
    }))
  }));
  assert.equal(response.status, 400);
});

test("rejects invalid product IDs", async () => {
  const response = await order(makeRequest("POST", {
    ...validOrder,
    items: [{ product_id: 0, quantity: 1 }]
  }));
  assert.equal(response.status, 400);
});

test("rejects invalid quantities", async () => {
  const response = await order(makeRequest("POST", {
    ...validOrder,
    items: [{ product_id: 1, quantity: 0 }]
  }));
  assert.equal(response.status, 400);
});

test("rejects quantities above 1000", async () => {
  const response = await order(makeRequest("POST", {
    ...validOrder,
    items: [{ product_id: 1, quantity: 1001 }]
  }));
  assert.equal(response.status, 400);
});

test("refuses database access when configuration is missing", async () => {
  process.env.DATABASE_URL = "";
  const response = await order(makeRequest("POST", validOrder));
  assert.equal(response.status, 500);
});
