import test from "node:test";
import assert from "node:assert/strict";
import { validateGatewayUrl } from "./gateway-url.js";

test("accepts local HTTP gateways", () => {
  for (const url of ["http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080"]) {
    assert.equal(validateGatewayUrl(url).ok, true, url);
  }
});

test("accepts remote HTTPS gateways and preserves session paths", () => {
  const result = validateGatewayUrl("https://emulator.example.test/session/abc");
  assert.deepEqual(result, { ok: true, url: "https://emulator.example.test/session/abc" });
});

test("rejects remote HTTP gateways", () => {
  const result = validateGatewayUrl("http://emulator.example.test");
  assert.equal(result.ok, false);
  assert.match(result.error, /HTTPS/);
});

test("rejects unsupported protocols and malformed URLs", () => {
  assert.equal(validateGatewayUrl("file:///etc/passwd").ok, false);
  assert.equal(validateGatewayUrl("not a URL").ok, false);
});

test("rejects credentials embedded in URLs", () => {
  const result = validateGatewayUrl("https://user:secret@emulator.example.test");
  assert.equal(result.ok, false);
  assert.match(result.error, /credentials/);
});

test("rejects query strings and fragments", () => {
  assert.equal(validateGatewayUrl("https://emulator.example.test?token=secret").ok, false);
  assert.equal(validateGatewayUrl("https://emulator.example.test/#fragment").ok, false);
});
