import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
const port = Number(process.env.PORT || 3001);
const modelId = process.env.ROBOFLOW_MODEL_ID || "microsoft/coco-53-rfdetr-pico-t1";
const apiKey = process.env.ROBOFLOW_API_KEY;
const rootDir = path.dirname(fileURLToPath(import.meta.url));
const maxImageBytes = 15 * 1024 * 1024;
const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

app.get("/api/health", (_request, response) => {
  response.json({ ready: Boolean(apiKey), modelId });
});

app.post(
  "/api/infer",
  express.raw({ type: "image/*", limit: maxImageBytes }),
  async (request, response) => {
    if (!apiKey) {
      response.status(503).json({
        error: "Add your private Roboflow API key to the .env file, then restart the app.",
      });
      return;
    }

    const contentType = request.header("x-image-content-type") || request.header("content-type") || "";
    if (!allowedTypes.has(contentType)) {
      response.status(415).json({ error: "Choose a JPG, PNG, or WebP image." });
      return;
    }

    if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
      response.status(400).json({ error: "The selected image is empty." });
      return;
    }

    if (request.body.length > maxImageBytes) {
      response.status(413).json({ error: "Choose an image smaller than 15 MB." });
      return;
    }

    try {
      const encodedModelId = modelId
        .split("/")
        .map((part) => encodeURIComponent(part))
        .join("/");
      const endpoint = new URL(`https://serverless.roboflow.com/${encodedModelId}`);
      endpoint.searchParams.set("confidence", "25");
      endpoint.searchParams.set("overlap", "30");

      const roboflowResponse = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: request.body.toString("base64"),
        signal: AbortSignal.timeout(45_000),
      });

      const result = await roboflowResponse.json().catch(() => null);
      if (!roboflowResponse.ok) {
        const status = roboflowResponse.status;
        const message = status === 401 || status === 403
          ? "Roboflow rejected the key or it does not have access to this model. Check the key in .env."
          : status === 404
            ? "Roboflow could not find this model endpoint. Check ROBOFLOW_MODEL_ID in .env."
            : status === 413
              ? "Roboflow rejected the image as too large. Try a smaller image."
              : status === 429 || status === 402
                ? "Roboflow could not process this request. Check your workspace usage and credits."
                : "Roboflow could not process this image. Try again in a moment.";

        response.status(status >= 400 && status < 600 ? status : 502).json({ error: message });
        return;
      }

      const predictions = Array.isArray(result?.predictions) ? result.predictions : [];
      response.json({
        modelId,
        image: result?.image ?? null,
        predictions,
      });
    } catch (error) {
      const message = error instanceof Error && error.name === "TimeoutError"
        ? "The inference request timed out. Try a smaller image or run it again."
        : "Could not reach Roboflow. Check your connection and try again.";
      response.status(502).json({ error: message });
    }
  },
);

app.use(express.static(path.join(rootDir, "dist")));
app.get("/{*path}", (_request, response) => {
  response.sendFile(path.join(rootDir, "dist", "index.html"));
});

app.listen(port, "127.0.0.1", () => {
  console.log(`Vision Review Desk server listening on http://127.0.0.1:${port}`);
});
