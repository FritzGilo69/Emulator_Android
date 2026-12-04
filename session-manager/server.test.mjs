import test from "node:test";
import assert from "node:assert/strict";
import { hasSessionCapacity, isEmulatorReadyResponse, ownerDigest, parseSessionPath, sessionIsExpired, validateApkUploadHeaders, validateAndroidPackageName, isValidScreenshotPng, isValidUiHierarchy } from "./server.mjs";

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

test("global session capacity includes sessions currently being provisioned", () => {
  assert.equal(hasSessionCapacity(0, 0, 1), true);
  assert.equal(hasSessionCapacity(0, 1, 1), false);
  assert.equal(hasSessionCapacity(1, 0, 1), false);
  assert.equal(hasSessionCapacity(3, 2, 8), true);
  assert.equal(hasSessionCapacity(3, 5, 8), false);
});

test("gateway readiness requires a successful emulator boot status", () => {
  assert.equal(isEmulatorReadyResponse(200, JSON.stringify({ booted: true })), true);
  assert.equal(isEmulatorReadyResponse(200, JSON.stringify({ booted: false })), false);
  assert.equal(isEmulatorReadyResponse(503, JSON.stringify({ booted: true })), false);
  assert.equal(isEmulatorReadyResponse(200, "not-json"), false);
  assert.equal(isEmulatorReadyResponse(200, "x".repeat(1_048_577)), false);
});

test("APK uploads require an accepted content type and stay within the size limit", () => {
  assert.deepEqual(validateApkUploadHeaders("application/vnd.android.package-archive", "1024"), { ok: true });
  assert.deepEqual(validateApkUploadHeaders("application/octet-stream", null), { ok: true });
  assert.equal(validateApkUploadHeaders("text/plain", "10").status, 415);
  assert.equal(validateApkUploadHeaders("application/vnd.android.package-archive", String(256 * 1024 * 1024 + 1)).status, 413);
  assert.equal(validateApkUploadHeaders("application/vnd.android.package-archive", "not-a-number").status, 413);
});

test("visual evidence validators accept bounded PNG screenshots and UI hierarchy XML only", () => {
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("payload")]);
  assert.equal(isValidScreenshotPng(png), true);
  assert.equal(isValidScreenshotPng(Buffer.from("not-png")), false);
  assert.equal(isValidScreenshotPng(Buffer.alloc(6 * 1024 * 1024 + 1)), false);
  assert.equal(isValidUiHierarchy(Buffer.from('<?xml version="1.0"?><hierarchy rotation="0"></hierarchy>')), true);
  assert.equal(isValidUiHierarchy(Buffer.from("not-xml")), false);
  assert.equal(isValidUiHierarchy(Buffer.alloc(1_048_577)), false);
});

test("Android package names are validated before launch commands", () => {
  assert.equal(validateAndroidPackageName("com.example.app"), true);
  assert.equal(validateAndroidPackageName("org.example_app.client2"), true);
  assert.equal(validateAndroidPackageName("com.example"), true);
  assert.equal(validateAndroidPackageName("com.example;id"), false);
  assert.equal(validateAndroidPackageName("com.example && reboot"), false);
  assert.equal(validateAndroidPackageName(""), false);
  assert.equal(validateAndroidPackageName("com..example"), false);
  assert.equal(validateAndroidPackageName("com.example."), false);
  assert.equal(validateAndroidPackageName("x".repeat(256)), false);
});
