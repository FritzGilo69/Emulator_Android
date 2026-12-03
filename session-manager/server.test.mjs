import test from "node:test";
import assert from "node:assert/strict";
import { ownerDigest, parseSessionPath, sessionIsExpired } from "./server.mjs";

test("owner digest is stable and does not reveal the email", () => {
  const a = ownerDigest("User@example.com", "test-secret");
  const b = ownerDigest("user@example.com", "test-secret");
  assert.equal(a, b);
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.notEqual(a, "user@example.com");
});

test("owner digest refuses missing identity or secret", () => {
  assert.throws(() => ownerDigest("", "secret"));
  assert.throws(() => ownerDigest("user@example.com", ""));
});

test("session paths are parsed and traversal paths are not accepted as IDs", () => {
  assert.deepEqual(parseSessionPath("/session/123e4567-e89b-12d3-a456-426614174000/api/v1/emulator/ws-jsep"), {
    id: "123e4567-e89b-12d3-a456-426614174000",
    path: "/api/v1/emulator/ws-jsep"
  });
  assert.equal(parseSessionPath("/session/../../etc/passwd"), null);
  assert.equal(parseSessionPath("/control/sessions"), null);
});

test("session expiry uses the supplied clock", () => {
  assert.equal(sessionIsExpired({ expiresAt: 1000 }, 999), false);
  assert.equal(sessionIsExpired({ expiresAt: 1000 }, 1000), true);
});
