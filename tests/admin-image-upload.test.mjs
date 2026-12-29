import test from "node:test";
import assert from "node:assert/strict";
import upload from "../netlify/functions/admin-image-upload.mjs";
import { createSession } from "../netlify/functions/_shared/auth.mjs";

process.env.ADMIN_SESSION_SECRET =
  "local-only-test-secret-for-image-upload-123456789";

process.env.MBL_STORAGE_ACCESS_KEY_ID = "";
process.env.MBL_STORAGE_SECRET_ACCESS_KEY = "";
process.env.AWS_ENDPOINT_URL_S3 = "";
process.env.MBL_STORAGE_REGION = "";

const token = createSession("test-admin");

const makeRequest = (method = "POST", body = "{}", extraHeaders = {}) =>
  new Request("https://example.com/.netlify/functions/admin-image-upload", {
    method,
    body: method === "GET" || method === "HEAD" ? undefined : body,
    headers: {
      host: "example.com",
      origin: "https://example.com",
      cookie: `__Host-mbl_admin=${token}`,
      "content-type": "application/json",
      ...extraHeaders
    }
  });

test("rejects unsupported methods", async () => {
  const response = await upload(makeRequest("GET"));
  assert.equal(response.status, 405);
});

test("rejects unauthenticated requests", async () => {
  const response = await upload(makeRequest("POST", "{}", { cookie: "" }));
  assert.equal(response.status, 401);
});

test("rejects missing origin", async () => {
  const response = await upload(makeRequest("POST", "{}", { origin: "" }));
  assert.equal(response.status, 403);
});

test("rejects foreign origin", async () => {
  const response = await upload(makeRequest("POST", "{}", {
    origin: "https://attacker.example"
  }));
  assert.equal(response.status, 403);
});

test("rejects incorrect content type", async () => {
  const response = await upload(makeRequest("POST", "{}", {
    "content-type": "text/plain"
  }));
  assert.equal(response.status, 415);
});

test("rejects malformed JSON", async () => {
  const response = await upload(makeRequest("POST", "{invalid"));
  assert.equal(response.status, 400);
});

test("rejects arrays as input", async () => {
  const response = await upload(makeRequest("POST", "[]"));
  assert.equal(response.status, 400);
});

test("rejects oversized declared requests", async () => {
  const response = await upload(makeRequest("POST", "{}", {
    "content-length": "9000"
  }));
  assert.equal(response.status, 413);
});

test("rejects requests exceeding actual body limit", async () => {
  const response = await upload(makeRequest("POST", "x".repeat(9000)));
  assert.equal(response.status, 413);
});

test("rejects unsupported image formats", async () => {
  const response = await upload(makeRequest("POST", JSON.stringify({
    contentType: "image/gif",
    size: 1000
  })));
  assert.equal(response.status, 400);
});

test("rejects zero-byte images", async () => {
  const response = await upload(makeRequest("POST", JSON.stringify({
    contentType: "image/jpeg",
    size: 0
  })));
  assert.equal(response.status, 400);
});

test("rejects images larger than 5 MB", async () => {
  const response = await upload(makeRequest("POST", JSON.stringify({
    contentType: "image/png",
    size: 5 * 1024 * 1024 + 1
  })));
  assert.equal(response.status, 400);
});

test("refuses uploads when storage configuration is missing", async () => {
  const response = await upload(makeRequest("POST", JSON.stringify({
    contentType: "image/webp",
    size: 1000
  })));
  assert.equal(response.status, 503);
});

test("rejects insecure storage endpoints", async () => {
  process.env.MBL_STORAGE_ACCESS_KEY_ID = "local-test-key";
  process.env.MBL_STORAGE_SECRET_ACCESS_KEY = "local-test-secret";
  process.env.AWS_ENDPOINT_URL_S3 = "http://storage.example.com";
  process.env.MBL_STORAGE_REGION = "auto";

  const response = await upload(makeRequest("POST", JSON.stringify({
    contentType: "image/jpeg",
    size: 1000
  })));
  assert.equal(response.status, 503);
});
