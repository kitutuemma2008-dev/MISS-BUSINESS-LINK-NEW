import test from "node:test";
import assert from "node:assert/strict";
import login from "../netlify/functions/admin-login.mjs";

const originalEnv = {
  DATABASE_URL: process.env.DATABASE_URL,
  ADMIN_SESSION_SECRET: process.env.ADMIN_SESSION_SECRET
};

process.env.DATABASE_URL = "";
process.env.ADMIN_SESSION_SECRET = "";

const makeRequest = (method = "POST", body = "{}", headers = {}) =>
  new Request("https://example.com/.netlify/functions/admin-login", {
    method,
    body: method === "GET" ? undefined : body,
    headers: {
      host: "example.com",
      origin: "https://example.com",
      "content-type": "application/json",
      ...headers
    }
  });

test("login rejects GET requests", async () => {
  const response = await login(makeRequest("GET"));
  assert.equal(response.status, 405);
});

test("login rejects a missing origin", async () => {
  const response = await login(makeRequest("POST", "{}", {
    origin: ""
  }));
  assert.equal(response.status, 403);
});

test("login rejects a foreign origin", async () => {
  const response = await login(makeRequest("POST", "{}", {
    origin: "https://attacker.example"
  }));
  assert.equal(response.status, 403);
});

test("login rejects incorrect content type", async () => {
  const response = await login(makeRequest("POST", "{}", {
    "content-type": "text/plain"
  }));
  assert.equal(response.status, 415);
});

test("login rejects JSONP content type", async () => {
  const response = await login(makeRequest("POST", "{}", {
    "content-type": "application/jsonp"
  }));
  assert.equal(response.status, 415);
});

test("login rejects malformed JSON", async () => {
  const response = await login(makeRequest("POST", "{invalid"));
  assert.equal(response.status, 400);
});

test("login rejects an array as input", async () => {
  const response = await login(makeRequest("POST", "[]"));
  assert.equal(response.status, 400);
});

test("login rejects missing credentials", async () => {
  const response = await login(makeRequest("POST", "{}"));
  assert.equal(response.status, 400);
});

test("login rejects invalid credential types", async () => {
  const response = await login(makeRequest(
    "POST",
    JSON.stringify({ username: "admin", password: 12345 })
  ));
  assert.equal(response.status, 400);
});

test("login rejects oversized declared requests", async () => {
  const response = await login(makeRequest("POST", "{}", {
    "content-length": "20000"
  }));
  assert.equal(response.status, 413);
});

test("login rejects requests exceeding the actual body limit", async () => {
  const largeBody = JSON.stringify({
    username: "admin",
    password: "x".repeat(17000)
  });

  const response = await login(makeRequest("POST", largeBody));
  assert.equal(response.status, 413);
});

test("login refuses to connect when database configuration is missing", async () => {
  const response = await login(makeRequest(
    "POST",
    JSON.stringify({ username: "admin", password: "test-password" })
  ));
  assert.equal(response.status, 503);
});

test.after(() => {
  if (originalEnv.DATABASE_URL === undefined) {
    delete process.env.DATABASE_URL;
  } else {
    process.env.DATABASE_URL = originalEnv.DATABASE_URL;
  }

  if (originalEnv.ADMIN_SESSION_SECRET === undefined) {
    delete process.env.ADMIN_SESSION_SECRET;
  } else {
    process.env.ADMIN_SESSION_SECRET = originalEnv.ADMIN_SESSION_SECRET;
  }
});
