import {
  BaseBoxStyle,
  BaseLabelStyle,
  annotationRenderers,
  createImageUrlMediaSource,
  createMediaSession,
  type DetectionFrame,
  type MediaSession,
} from "supervision";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, DragEvent, ReactNode } from "react";
import type { InferenceResponse, ReviewDecision, ReviewDecisions } from "./types";

const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

interface InspectionContext {
  customer: string;
  site: string;
  inspector: string;
  notes: string;
}

const EMPTY_CONTEXT: InspectionContext = { customer: "", site: "", inspector: "", notes: "" };

function makeFrame(result: InferenceResponse): DetectionFrame {
  return {
    detections: result.predictions.map((prediction, index) => ({
      className: prediction.class,
      confidence: prediction.confidence,
      id: `prediction-${index}`,
      rect: {
        // Roboflow and Supervision JS both use center coordinates for x/y.
        x: prediction.x,
        y: prediction.y,
        width: prediction.width,
        height: prediction.height,
      },
    })),
    endTime: 1,
    frameIndex: 0,
    mediaTime: 0,
  };
}

function formatConfidence(confidence: number): string {
  return `${Math.round(confidence * 100)}%`;
}

export default function App() {
  const inputRef = useRef<HTMLInputElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<MediaSession | null>(null);
  const inferenceControllerRef = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<InferenceResponse | null>(null);
  const [decisions, setDecisions] = useState<ReviewDecisions>({});
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [inspection, setInspection] = useState<InspectionContext>(() => EMPTY_CONTEXT);
  const detectionFrame = useMemo(() => result ? makeFrame(result) : null, [result]);

  const clearSession = useCallback(() => {
    sessionRef.current?.destroy();
    sessionRef.current = null;
    if (viewerRef.current) viewerRef.current.replaceChildren();
  }, []);

  useEffect(() => {
    if (!file || !detectionFrame || !viewerRef.current) return;
    let disposed = false;
    const imageUrl = URL.createObjectURL(file);

    void createMediaSession({
      container: viewerRef.current,
      media: createImageUrlMediaSource(imageUrl),
      detections: { frames: [detectionFrame] },
      presentation: {
        renderers: [
          annotationRenderers.box({ style: new BaseBoxStyle() }),
          annotationRenderers.label({
            style: new BaseLabelStyle({ includeConfidence: true }),
          }),
        ],
      },
    })
      .then((session) => {
        if (disposed) {
          session.destroy();
          URL.revokeObjectURL(imageUrl);
          return;
        }
        sessionRef.current = session;
      })
      .catch((caught) => {
        URL.revokeObjectURL(imageUrl);
        console.error("Supervision image preview failed:", caught);
        if (!disposed) {
          const detail = caught instanceof Error ? ` ${caught.message}` : "";
          setError(`The image preview could not be prepared.${detail}`);
        }
      });

    return () => {
      disposed = true;
      sessionRef.current?.destroy();
      sessionRef.current = null;
      URL.revokeObjectURL(imageUrl);
    };
  }, [file, detectionFrame]);

  useEffect(() => () => clearSession(), [clearSession]);

  const openFilePicker = () => inputRef.current?.click();

  const handleFile = async (selectedFile: File | undefined) => {
    if (!selectedFile) return;
    if (!ACCEPTED_IMAGE_TYPES.includes(selectedFile.type)) {
      setError("Choose a JPG, PNG, or WebP image.");
      return;
    }
    if (selectedFile.size > 15 * 1024 * 1024) {
      setError("Choose an image smaller than 15 MB.");
      return;
    }

    clearSession();
    inferenceControllerRef.current?.abort();
    const controller = new AbortController();
    inferenceControllerRef.current = controller;
    setFile(selectedFile);
    setResult(null);
    setDecisions({});
    setError("");
    setLoading(true);
    setFilter("all");

    try {
      const response = await fetch("/api/infer", {
        method: "POST",
        headers: { "x-image-content-type": selectedFile.type },
        body: selectedFile,
        signal: controller.signal,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Inference failed.");

      const inference = body as InferenceResponse;
      setResult(inference);
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(caught instanceof Error ? caught.message : "Could not run detection. Try again.");
      }
    } finally {
      if (inferenceControllerRef.current === controller) {
        inferenceControllerRef.current = null;
        setLoading(false);
      }
    }
  };

  const onInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    void handleFile(event.target.files?.[0]);
    event.target.value = "";
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    void handleFile(event.dataTransfer.files[0]);
  };

  const setDecision = (id: string, decision: ReviewDecision) => {
    setDecisions((current) => {
      if (current[id] === decision) {
        const next = { ...current };
        delete next[id];
        return next;
      }
      return { ...current, [id]: decision };
    });
  };

  const detections = result?.predictions ?? [];
  const acceptedCount = Object.values(decisions).filter((value) => value === "accepted").length;
  const flaggedCount = Object.values(decisions).filter((value) => value === "flagged").length;
  const pendingCount = Math.max(detections.length - acceptedCount - flaggedCount, 0);
  const visibleDetections = detections
    .map((prediction, index) => ({ prediction, id: `prediction-${index}` }))
    .filter(({ id }) => filter === "all"
      || (filter === "pending" ? !decisions[id] : decisions[id] === filter));

  const exportReview = () => {
    if (!file || !result) return;
    const review = {
      inspection: { ...inspection },
      image: { name: file.name, size: file.size, type: file.type },
      modelId: result.modelId,
      reviewedAt: new Date().toISOString(),
      detections: result.predictions.map((prediction, index) => ({
        ...prediction,
        review: decisions[`prediction-${index}`] ?? "pending",
      })),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(review, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${file.name.replace(/\.[^.]+$/, "")}-review.json`;
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const clearReview = () => {
    setDecisions({});
  };

  const startNewInspection = () => {
    const hasWork = Boolean(file || result || Object.values(inspection).some(Boolean));
    if (hasWork && !window.confirm("Start a new inspection? This clears the current image, review decisions, and inspection details from this browser.")) return;

    inferenceControllerRef.current?.abort();
    inferenceControllerRef.current = null;
    clearSession();
    if (inputRef.current) inputRef.current.value = "";
    setFile(null);
    setResult(null);
    setDecisions({});
    setInspection(EMPTY_CONTEXT);
    setLoading(false);
    setDragging(false);
    setFilter("all");
    setError("");
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Vision Review Desk home">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
          <span>vision<span className="brand-light">desk</span></span>
        </a>
        <div className="topbar-right">
          <span className="connection-status"><span /> Roboflow cloud inference</span>
          <span className="topbar-divider" />
          <span className="avatar">NM</span>
        </div>
      </header>

      <section className="page-heading" id="top">
        <div>
          <div className="eyebrow"><span className="eyebrow-dot" /> FIELD EVIDENCE REVIEW</div>
          <h1>Review an image</h1>
          <p>Give each model suggestion the context and human decision it needs.</p>
        </div>
        <div className="heading-actions">
          {result && <button className="button button-secondary" onClick={exportReview}>Export review <span aria-hidden="true">↓</span></button>}
          <button className="button button-secondary" onClick={startNewInspection}>New inspection</button>
          <button className="button button-primary" onClick={openFilePicker}><span aria-hidden="true">＋</span> Upload image</button>
        </div>
      </section>

      <input ref={inputRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={onInputChange} />

      <section className="inspection-context panel" aria-labelledby="inspection-context-title">
        <div className="context-heading">
          <div><h2 id="inspection-context-title">Inspection context</h2><p>This review clears when you refresh. Export it first if you want to keep a copy.</p></div>
          <span className="context-local"><span /> Current review</span>
        </div>
        <div className="context-fields">
          <label>Customer or project<input value={inspection.customer} onChange={(event) => setInspection((current) => ({ ...current, customer: event.target.value }))} placeholder="e.g. North warehouse" /></label>
          <label>Site or location<input value={inspection.site} onChange={(event) => setInspection((current) => ({ ...current, site: event.target.value }))} placeholder="e.g. Loading bay 2" /></label>
          <label>Reviewer<input value={inspection.inspector} onChange={(event) => setInspection((current) => ({ ...current, inspector: event.target.value }))} placeholder="Your name" /></label>
          <label className="context-notes">Inspection note<input value={inspection.notes} onChange={(event) => setInspection((current) => ({ ...current, notes: event.target.value }))} placeholder="What should the reviewer keep in mind?" /></label>
        </div>
      </section>

      <section className="stats-grid" aria-label="Review summary">
        <StatCard label="Detections" value={result ? detections.length : "—"} icon="⌖" tone="blue" />
        <StatCard label="Accepted" value={result ? acceptedCount : "—"} icon="✓" tone="green" />
        <StatCard label="Flagged" value={result ? flaggedCount : "—"} icon="!" tone="red" />
        <StatCard label="Still to review" value={result ? pendingCount : "—"} icon="◷" tone="amber" />
      </section>

      {error && <div className="alert" role="alert"><span className="alert-icon">!</span><span>{error}</span><button onClick={() => setError("")} aria-label="Dismiss error">×</button></div>}

      <section className="workspace-grid">
        <div className="panel image-panel">
          <div className="panel-header">
            <div>
              <h2>Image & detections</h2>
              <p>{file ? file.name : "Upload an image to start a review"}</p>
            </div>
            {result && <span className="model-pill"><span /> {result.modelId}</span>}
          </div>

          <div
            className={`viewer-area${dragging ? " viewer-area-dragging" : ""}${!result ? " viewer-area-empty" : ""}`}
            onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
          >
            {result && file ? (
              <div ref={viewerRef} className="media-viewer" aria-label="Image with model detection boxes" />
            ) : (
              <div className="empty-upload">
                <div className="upload-illustration"><span className="upload-spark">✦</span><span className="upload-image-icon">▧</span><span className="upload-plus">+</span></div>
                <h3>{loading ? "Running detection…" : "Drop an image to begin"}</h3>
                <p>{loading ? "Sending one image to Roboflow for inference." : "We’ll find objects first. You make the final call."}</p>
                <button className="button button-primary" onClick={openFilePicker} disabled={loading}>{loading ? <span className="spinner" /> : "Choose an image"}</button>
                <span className="file-hint">JPG, PNG, or WebP · up to 15 MB</span>
              </div>
            )}
          </div>

          <div className="viewer-footer">
            <span><span className="legend-box" /> Model detection</span>
            <span className="privacy-note"><span className="privacy-dot" /> Image sent to Roboflow Cloud for inference</span>
          </div>
        </div>

        <div className="panel review-panel">
          <div className="panel-header review-header">
            <div>
              <h2>Review detections <span className="count-badge">{result ? detections.length : 0}</span></h2>
              <p>Accept correct results or flag them for follow-up.</p>
            </div>
            {result && <button className="text-button" onClick={clearReview}>Reset decisions</button>}
          </div>

          {!result ? (
            <div className="review-empty">
              <div className="review-empty-icon">✓</div>
              <strong>Nothing to review yet</strong>
              <span>Your detections will appear here after an image is processed.</span>
            </div>
          ) : detections.length === 0 ? (
            <div className="review-empty">
              <div className="review-empty-icon empty-search">⌕</div>
              <strong>No objects detected</strong>
              <span>Try another image or use a clearer view of the objects.</span>
            </div>
          ) : (
            <>
              <div className="filter-row" role="tablist" aria-label="Filter detections">
                <FilterButton value="all" current={filter} count={detections.length} onSelect={setFilter}>All</FilterButton>
                <FilterButton value="pending" current={filter} count={pendingCount} onSelect={setFilter}>Pending</FilterButton>
                <FilterButton value="accepted" current={filter} count={acceptedCount} onSelect={setFilter}>Accepted</FilterButton>
                <FilterButton value="flagged" current={filter} count={flaggedCount} onSelect={setFilter}>Flagged</FilterButton>
              </div>
              <div className="detection-list">
                {visibleDetections.map(({ prediction, id }, index) => {
                  const decision = decisions[id];
                  return (
                    <article className={`detection-card${decision ? ` detection-${decision}` : ""}`} key={id}>
                      <div className="detection-card-top">
                        <span className="detection-index">{String(index + 1).padStart(2, "0")}</span>
                        <div className="detection-name">
                          <strong>{prediction.class}</strong>
                          <span>{formatConfidence(prediction.confidence)} confidence</span>
                        </div>
                        <span className={`decision-badge${decision ? ` badge-${decision}` : " badge-pending"}`}>
                          {decision === "accepted" ? "Accepted" : decision === "flagged" ? "Flagged" : "Pending"}
                        </span>
                      </div>
                      <div className="confidence-track"><span style={{ width: `${Math.min(Math.max(prediction.confidence * 100, 0), 100)}%` }} /></div>
                      <div className="detection-actions">
                        <button className={`decision-button accept-button${decision === "accepted" ? " selected" : ""}`} onClick={() => setDecision(id, "accepted")} aria-pressed={decision === "accepted"}><span>✓</span> Accept</button>
                        <button className={`decision-button flag-button${decision === "flagged" ? " selected" : ""}`} onClick={() => setDecision(id, "flagged")} aria-pressed={decision === "flagged"}><span>!</span> Flag</button>
                      </div>
                    </article>
                  );
                })}
              </div>
              <div className="review-panel-footer"><span>Export review to keep these decisions</span><span className="saved-indicator"><span /> Current review</span></div>
            </>
          )}
        </div>
      </section>

      <footer className="page-footer"><span>VISION REVIEW DESK</span><span>Model suggestions are reviewed by a person before action.</span></footer>
    </main>
  );
}

function StatCard({ label, value, icon, tone }: { label: string; value: string | number; icon: string; tone: string }) {
  return <article className="stat-card"><span className={`stat-icon stat-${tone}`}>{icon}</span><span className="stat-copy"><span>{label}</span><strong>{value}</strong></span></article>;
}

function FilterButton({ value, current, count, onSelect, children }: { value: string; current: string; count: number; onSelect: (value: string) => void; children: ReactNode }) {
  return <button role="tab" aria-selected={current === value} className={`filter-button${current === value ? " filter-active" : ""}`} onClick={() => onSelect(value)}>{children}<span>{count}</span></button>;
}
