export interface RoboflowPrediction {
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
  class: string;
  class_id?: number;
}

export interface InferenceResponse {
  modelId: string;
  image: { width?: number; height?: number } | null;
  predictions: RoboflowPrediction[];
}

export type ReviewDecision = "accepted" | "flagged";
export type ReviewDecisions = Record<string, ReviewDecision>;
