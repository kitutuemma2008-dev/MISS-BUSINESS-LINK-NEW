import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

process.env.ADMIN_SESSION_SECRET = "test-only-secret-key-for-local-auth-tests-123456789";

const auth = await import("../netlify/functions/_shared/auth.mjs");
const checkHandler = (await import("../netlify/functions/admin-check.mjs")).default;

const COOKIE = "__Host-mbl_admin";

function requestWithCookie(token) {
  return new Request("https://localhost/.netlify/functions/admin-check", {
    headers: { cookie: `${COOKIE}=${token}` }
  });
}

function makeToken(payload) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", process.env.ADMIN_SESSION_SECRET)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${signature}`;
}

test("creates and verifies a valid admin session", () => {
  const token = auth.createSession("TestAdmin");
  const session = auth.verifySession(requestWithCookie(token));

  assert.equal(session.username, "TestAdmin");
  assert.ok(session.expires > Date.now());
});

test("rejects a missing session cookie", () => {
  assert.equal(auth.verifySession(new Request("https://localhost")), null);
});

test("rejects a modified session token", () => {
  const token = auth.createSession("TestAdmin");
  const modified = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");

  assert.equal(auth.verifySession(requestWithCookie(modified)), null);
});

test("rejects an expired session", () => {
  const token = makeToken({
    username: "TestAdmin",
    expires: Date.now() - 1000
  });

  assert.equal(auth.verifySession(requestWithCookie(token)), null);
});

test("rejects malformed session payloads", () => {
  const token = makeToken({
    username: "",
    expires: Date.now() + 60000
  });

  assert.equal(auth.verifySession(requestWithCookie(token)), null);
});

test("session cookie has required security attributes", () => {
  const cookie = auth.sessionCookie("test-token");

  for (const attribute of [
    "HttpOnly",
    "Secure",
    "SameSite=Strict",
    "Path=/",
    "Max-Age=28800"
  ]) {
    assert.ok(cookie.includes(attribute), `Missing ${attribute}`);
  }
});

test("admin session check rejects POST requests", async () => {
  const response = await checkHandler(
    new Request("https://localhost/admin-check", { method: "POST" })
  );

  assert.equal(response.status, 405);
});

test("admin session check rejects unauthenticated requests", async () => {
  const response = await checkHandler(
    new Request("https://localhost/admin-check")
  );

  assert.equal(response.status, 401);
  assert.equal((await response.json()).authenticated, false);
});

test("admin session check accepts a valid session", async () => {
  const token = auth.createSession("TestAdmin");
  const response = await checkHandler(requestWithCookie(token));

  assert.equal(response.status, 200);

  const data = await response.json();
  assert.equal(data.authenticated, true);
  assert.equal(data.username, "TestAdmin");
});

console.log("Running isolated authentication security tests...");
