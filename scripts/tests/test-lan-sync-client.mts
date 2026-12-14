import assert from "node:assert/strict";
import {
  classifyLanNetworkError,
  fetchLan,
  LAN_FETCH_TIMEOUT_MS,
} from "../../src/lib/lan-sync-client";

function abortError(message = "signal is aborted without reason") {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

function testClassify() {
  const timeout = classifyLanNetworkError(abortError(), "timeout");
  assert.equal(timeout.cancelled, false);
  assert.equal(timeout.cancelReason, "timeout");
  assert.match(timeout.message, /timed out/i);
  assert.doesNotMatch(timeout.message, /aborted without reason/);

  const superseded = classifyLanNetworkError(abortError(), "superseded");
  assert.equal(superseded.cancelled, true);
  assert.equal(superseded.cancelReason, "superseded");
  assert.doesNotMatch(superseded.message, /aborted without reason/);

  const bare = classifyLanNetworkError(abortError());
  assert.equal(bare.cancelled, false);
  assert.equal(bare.message, "Laptop unreachable (timed out)");
}

async function testTimeoutAbort() {
  const previous = globalThis.fetch;
  globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(abortError());
      });
    })) as typeof fetch;
  const started = Date.now();
  try {
    await fetchLan("http://127.0.0.1:9/v1/live", { method: "GET" }, { operation: "pull", timeoutMs: 40 });
    assert.fail("expected timeout");
  } catch (error) {
    assert.equal((error as Error).message, "Laptop unreachable (timed out)");
    assert.equal((error as { cancelled?: boolean }).cancelled, false);
    assert.equal((error as { cancelReason?: string }).cancelReason, "timeout");
    assert.ok(Date.now() - started >= 35);
  } finally {
    globalThis.fetch = previous;
  }
}

async function testSupersededAbort() {
  const previous = globalThis.fetch;
  const controller = new AbortController();
  globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(abortError());
      });
    })) as typeof fetch;
  const pending = fetchLan(
    "http://127.0.0.1:9/v1/live",
    { method: "GET" },
    { operation: "pull", extraSignal: controller.signal, timeoutMs: 5_000 },
  );
  controller.abort("superseded");
  try {
    await pending;
    assert.fail("expected cancel");
  } catch (error) {
    assert.equal((error as { cancelled?: boolean }).cancelled, true);
    assert.equal((error as { cancelReason?: string }).cancelReason, "superseded");
    assert.doesNotMatch((error as Error).message, /aborted without reason/);
  } finally {
    globalThis.fetch = previous;
  }
}

async function main() {
  testClassify();
  await testTimeoutAbort();
  await testSupersededAbort();
  assert.equal(LAN_FETCH_TIMEOUT_MS, 4000);
  console.log("lan-sync-client tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
