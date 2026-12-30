import test from "node:test";
import assert from "node:assert/strict";
import posReceipt from "../netlify/functions/pos-receipt.mjs";
import { createSession } from "../netlify/functions/_shared/auth.mjs";

process.env.ADMIN_SESSION_SECRET =
  "local-only-test-secret-for-pos-receipt-123456789";

const token = createSession("pos-test-admin");

function makeRequest({
  method = "GET",
  authenticated = true,
  id = "1"
} = {}) {
  const headers = {};

  if (authenticated) {
    headers.cookie = `__Host-mbl_admin=${token}`;
  }

  return new Request(
    `https://example.com/.netlify/functions/pos-receipt?id=${encodeURIComponent(id)}`,
    { method, headers }
  );
}

test("receipt endpoint rejects unsupported methods", async () => {
  const response = await posReceipt(makeRequest({ method: "POST" }));
  assert.equal(response.status, 405);
});

test("receipt endpoint rejects unauthenticated requests", async () => {
  const response = await posReceipt(
    makeRequest({ authenticated: false })
  );
  assert.equal(response.status, 401);
});

test("receipt endpoint rejects zero as a receipt number", async () => {
  const response = await posReceipt(makeRequest({ id: "0" }));
  assert.equal(response.status, 400);
});

test("receipt endpoint rejects non-numeric receipt numbers", async () => {
  const response = await posReceipt(makeRequest({ id: "abc" }));
  assert.equal(response.status, 400);
});

test("receipt endpoint rejects numbers larger than BIGINT", async () => {
  const response = await posReceipt(
    makeRequest({ id: "9223372036854775808" })
  );
  assert.equal(response.status, 400);
});

test("receipt endpoint returns unavailable when database configuration is missing", async () => {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "";

  try {
    const response = await posReceipt(makeRequest());
    assert.equal(response.status, 503);
  } finally {
    process.env.DATABASE_URL = previous;
  }
});
