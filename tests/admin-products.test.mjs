import test from "node:test";
import assert from "node:assert/strict";
import products from "../netlify/functions/admin-products.mjs";
import { createSession } from "../netlify/functions/_shared/auth.mjs";

process.env.ADMIN_SESSION_SECRET =
  "local-only-test-secret-for-admin-products-123456789";

process.env.DATABASE_URL = "";

const token = createSession("test-admin");

const makeRequest = (method = "GET", headers = {}) =>
  new Request("https://example.com/.netlify/functions/admin-products", {
    method,
    headers: {
      host: "example.com",
      cookie: `__Host-mbl_admin=${token}`,
      ...headers
    }
  });

test("product endpoint rejects unsupported methods", async () => {
  const response = await products(makeRequest("OPTIONS"));
  assert.equal(response.status, 405);
});

test("product endpoint rejects unauthenticated requests", async () => {
  const response = await products(
    makeRequest("GET", { cookie: "" })
  );
  assert.equal(response.status, 401);
});

test("product endpoint rejects a missing origin on updates", async () => {
  const response = await products(makeRequest("POST", {
    "content-type": "application/json"
  }));
  assert.equal(response.status, 403);
});

test("product endpoint rejects a foreign origin", async () => {
  const response = await products(makeRequest("POST", {
    origin: "https://attacker.example",
    "content-type": "application/json"
  }));
  assert.equal(response.status, 403);
});

test("product endpoint refuses database access when configuration is missing", async () => {
  const response = await products(makeRequest("GET"));
  assert.equal(response.status, 503);
});

test("product endpoint rejects writes when database configuration is missing", async () => {
  const response = await products(makeRequest("POST", {
    origin: "https://example.com",
    "content-type": "application/json"
  }));
  assert.equal(response.status, 503);
});
