# Vision Review Desk

I built this small prototype to explore a practical computer-vision review flow: a model suggests objects in an image, then a person checks each suggestion before acting on it.

Upload an image, inspect the model's boxes and confidence scores, accept or flag each detection, and export the review as JSON. This is a portfolio demo, not a production inspection system.

## Screenshots

These screenshots show the review before decisions are made, and then after a reviewer accepts or flags detections.

![Review overview](docs/screenshots/review-overview.png)
![Review decisions](docs/screenshots/review-decisions.png)

## How it works

1. Add optional inspection details: project, site, reviewer, and a note.
2. Upload a JPG, PNG, or WebP image.
3. The React app sends the image to a local Node and Express endpoint.
4. The server calls Roboflow's hosted inference API and returns the predictions.
5. Supervision JS renders the boxes, labels, and confidence scores over the image.
6. Review each detection, then export the image details, inspection context, and decisions as JSON.

## A few implementation choices

- **Keep the API key on the server.** The browser calls the local API; the Node server reads the private key from `.env` and sends it to Roboflow in an Authorization header.
- **Keep model output separate from review decisions.** Accepting or flagging a detection does not change the model's prediction.
- **Use Supervision JS for the image view.** The app passes detections as data to a media session and uses annotation renderers for boxes and labels.
- **Keep this first version simple to run.** The image, inspection details, and decisions stay in the active page. The image is sent to Roboflow Cloud for inference; this app does not save it to its own database.

Click **New inspection** or refresh the page to clear the current review. Export the JSON first if you want to keep a copy. Uploading the same image again runs a new inference and starts with pending decisions.

## Model and limits

The default model is [Roboflow's Microsoft COCO object-detection model](https://universe.roboflow.com/microsoft/coco). It is useful for trying the review flow with everyday objects; it is not trained for a specific customer or industrial inspection task. Set `ROBOFLOW_MODEL_ID` in `.env` if you want to use another compatible model.

This prototype has no login, shared team workspace, server-side review history, multi-image inspection session, video capture, or device management. Those would need to be designed before using a tool like this in a real inspection workflow.

## Run locally

### Requirements

- Node.js 20.6 or newer.
- A Roboflow API key with access to the selected model.

### Start the app

1. Clone or download this project, then open its folder in Terminal.
2. Install the locked dependencies:

   ```bash
   npm ci
   ```

3. Create your local environment file:

   ```bash
   cp .env.example .env
   ```

4. Add your key after `ROBOFLOW_API_KEY=` in `.env`. Keep this file private; it is excluded from Git.
5. Start the app:

   ```bash
   npm run dev
   ```

6. Open the local URL printed by Vite, usually `http://127.0.0.1:5173`.

The app accepts images up to 15 MB. Each image is sent to Roboflow Cloud for inference, which may use workspace credits. Check your workspace usage before running many inferences.

## Production build

```bash
npm run build
npm start
```

The Node server serves the built frontend and inference endpoint on port `3001` by default. Set `PORT` in `.env` to change it.

## Verify a change

```bash
npm ci
npm test
npm run build
```

The API tests use local HTTP requests and a stubbed inference service. They cover valid detections, a valid empty result, malformed model output, upload limits, and upstream errors without using a Roboflow key or credits. The server rejects malformed model responses instead of reporting that no objects were detected. GitHub Actions runs these checks with Node.js 22 on pull requests and pushes to `main`.

The tests do not exercise live model inference or the browser's image annotation renderer.
