import assert from "node:assert/strict";
import { test } from "node:test";
import { devRendererOrigin } from "./dev-renderer-origin.js";

test("development accepts loopback Vite origins used by the app and smoke scripts", () => {
  assert.equal(devRendererOrigin(), "http://localhost:5173");
  assert.equal(devRendererOrigin("http://127.0.0.1:5174/"), "http://127.0.0.1:5174");
  assert.equal(devRendererOrigin("https://[::1]:5173"), "https://[::1]:5173");
});

test("development refuses remote, credential-bearing and non-origin renderer URLs", () => {
  for (const url of [
    "https://example.invalid",
    "http://192.0.2.1:5173",
    "http://localhost.example.invalid:5173",
    "http://localhost:5173/custom",
    "http://user:secret@localhost:5173",
    "file:///index.html",
  ]) {
    assert.throws(() => devRendererOrigin(url), /local renderer origin/);
  }
});
