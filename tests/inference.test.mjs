import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createApp } from "../server.mjs";

const prediction = { x: 12, y: 15, width: 8, height: 10, confidence: 0.8, class: "cup" };
const image = { width: 40, height: 40 };
const imageBytes = Buffer.from([1, 2, 3]);

async function startApi(t, { apiKey = "test-key", fetchInference = async () => {
  assert.fail("Unexpected inference request");
} } = {}) {
  const server = createApp({ apiKey, modelId: "test/model", fetchInference }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const { port } = server.address();
  return ({ type = "image/png", body = imageBytes } = {}) => fetch(`http://127.0.0.1:${port}/api/infer`, {
    method: "POST",
    headers: { "Content-Type": type },
    body,
  });
}

test("preserves valid predictions and sends the image as base64 with server-side authorization", async (t) => {
  const infer = await startApi(t, {
    fetchInference: async (url, options) => {
      assert.equal(url.pathname, "/test/model");
      assert.equal(options.headers.Authorization, "Bearer test-key");
      assert.equal(options.body, imageBytes.toString("base64"));
      return Response.json({ image, predictions: [prediction] });
    },
  });
  const response = await infer();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { modelId: "test/model", image, predictions: [prediction] });
});

test("allows a successful response with an explicitly empty predictions array", async (t) => {
  const infer = await startApi(t, { fetchInference: async () => Response.json({ image, predictions: [] }) });
  const response = await infer();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { modelId: "test/model", image, predictions: [] });
});

for (const [name, payload] of [
  ["non-JSON", () => new Response("not JSON")],
  ["missing predictions", () => Response.json({ image })],
  ["non-array predictions", () => Response.json({ predictions: {} })],
  ["invalid item in otherwise valid predictions", () => Response.json({ predictions: [prediction, null] })],
  ["invalid coordinates", () => Response.json({ predictions: [{ ...prediction, x: "12" }] })],
  ["non-positive box size", () => Response.json({ predictions: [{ ...prediction, width: 0 }] })],
  ["invalid confidence", () => Response.json({ predictions: [{ ...prediction, confidence: 1.2 }] })],
  ["missing label", () => Response.json({ predictions: [{ ...prediction, class: "" }] })],
]) {
  test(`rejects malformed successful upstream response: ${name}`, async (t) => {
    const infer = await startApi(t, { fetchInference: async () => payload() });
    const response = await infer();
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: "Roboflow returned an invalid detection response. Try again." });
  });
}

test("returns a JSON 413 without calling inference when the upload exceeds the limit", async (t) => {
  const infer = await startApi(t);
  const response = await infer({ body: Buffer.alloc(15 * 1024 * 1024 + 1) });
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: "Choose an image smaller than 15 MB." });
});

test("rejects an empty upload", async (t) => {
  const infer = await startApi(t);
  const response = await infer({ body: Buffer.alloc(0) });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "The selected image is empty." });
});

test("rejects unsupported content types", async (t) => {
  const infer = await startApi(t);
  const response = await infer({ type: "image/gif" });
  assert.equal(response.status, 415);
  assert.deepEqual(await response.json(), { error: "Choose a JPG, PNG, or WebP image." });
});

test("returns a configuration error without calling inference when the key is missing", async (t) => {
  const infer = await startApi(t, { apiKey: "" });
  const response = await infer();
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /private Roboflow API key/);
});

test("preserves a helpful error for upstream rate limits", async (t) => {
  const infer = await startApi(t, { fetchInference: async () => Response.json({}, { status: 429 }) });
  const response = await infer();
  assert.equal(response.status, 429);
  assert.match((await response.json()).error, /usage and credits/);
});

test("reports upstream timeouts", async (t) => {
  const infer = await startApi(t, { fetchInference: async () => {
    throw new DOMException("Timed out", "TimeoutError");
  } });
  const response = await infer();
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /timed out/);
});
