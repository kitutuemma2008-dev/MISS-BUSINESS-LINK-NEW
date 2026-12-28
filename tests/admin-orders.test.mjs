import test from "node:test";
import assert from "node:assert/strict";
import orders from "../netlify/functions/admin-orders.mjs";
import { createSession } from "../netlify/functions/_shared/auth.mjs";

process.env.ADMIN_SESSION_SECRET =
  "local-only-test-secret-for-admin-orders-123456789";

process.env.DATABASE_URL = "";

const token = createSession("test-admin");

const makeRequest = (method = "GET", body, extraHeaders = {}) =>
  new Request("https://example.com/.netlify/functions/admin-orders", {
    method,
    body: method === "GET" ? undefined : body,
    headers: {
      host: "example.com",
      cookie: `__Host-mbl_admin=${token}`,
      ...extraHeaders
    }
  });

test("orders endpoint rejects unsupported methods", async () => {
  const response = await orders(makeRequest("POST"));
  assert.equal(response.status, 405);
});

test("orders endpoint rejects unauthenticated requests", async () => {
  const response = await orders(
    makeRequest("GET", undefined, { cookie: "" })
  );
  assert.equal(response.status, 401);
});

test("orders endpoint rejects PATCH with missing origin", async () => {
  const response = await orders(makeRequest("PATCH", "{}", {
    "content-type": "application/json"
  }));
  assert.equal(response.status, 403);
});

test("orders endpoint rejects a foreign origin", async () => {
  const response = await orders(makeRequest("PATCH", "{}", {
    origin: "https://attacker.example",
    "content-type": "application/json"
  }));
  assert.equal(response.status, 403);
});

test("orders endpoint refuses database access when configuration is missing", async () => {
  const response = await orders(makeRequest("GET"));
  assert.equal(response.status, 503);
});

test("orders endpoint rejects PATCH when database configuration is missing", async () => {
  const response = await orders(makeRequest("PATCH", "{}", {
    origin: "https://example.com",
    "content-type": "application/json"
  }));
  assert.equal(response.status, 503);
});
