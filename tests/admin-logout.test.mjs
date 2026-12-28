import test from "node:test";
import assert from "node:assert/strict";
import logout from "../netlify/functions/admin-logout.mjs";

const makeRequest = (method = "POST", headers = {}) =>
  new Request("https://example.com/.netlify/functions/admin-logout", {
    method,
    headers
  });

test("logout rejects GET requests", async () => {
  const response = await logout(makeRequest("GET"));
  assert.equal(response.status, 405);
});

test("logout rejects a missing origin", async () => {
  const response = await logout(makeRequest("POST", {
    host: "example.com"
  }));
  assert.equal(response.status, 403);
});

test("logout rejects a different origin", async () => {
  const response = await logout(makeRequest("POST", {
    host: "example.com",
    origin: "https://attacker.example"
  }));
  assert.equal(response.status, 403);
});

test("logout clears the session cookie securely", async () => {
  const response = await logout(makeRequest("POST", {
    host: "example.com",
    origin: "https://example.com"
  }));

  assert.equal(response.status, 200);

  const cookie = response.headers.get("set-cookie");
  assert.ok(cookie);
  assert.match(cookie, /__Host-mbl_admin=/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /Secure/i);
  assert.match(cookie, /SameSite=Strict/i);
  assert.match(cookie, /Path=\//);
  assert.match(cookie, /Max-Age=0/);

  const data = await response.json();
  assert.equal(data.success, true);
});
