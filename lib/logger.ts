import fs from "fs";
import path from "path";

const LOG_DIR = path.join(process.cwd(), "logs");
const LLM_LOG_FILE = path.join(LOG_DIR, "llm-responses.log");

function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}

function formatTimestamp(): string {
  return new Date().toISOString();
}

export function logLLMResponse(params: {
  endpoint: string;
  timestamp: number;
  action?: string;
  compareTime?: number;
  request?: Record<string, any>;
  response: string;
  parsed?: Record<string, any>;
}) {
  ensureLogDir();
  
  const logEntry = {
    logged_at: formatTimestamp(),
    endpoint: params.endpoint,
    video_timestamp: params.timestamp,
    action: params.action || null,
    compare_time: params.compareTime ?? null,
    request_summary: params.request ? {
      video_id: params.request.video_id,
      t_sec: params.request.t_sec,
      has_frame: !!params.request.frame_image_base64,
      has_compare_frame: !!params.request.compare_frame_image_base64,
      suggested_action: params.request.suggested_action,
    } : null,
    raw_response_length: params.response.length,
    raw_response: params.response,
    parsed_response: params.parsed || null,
  };
  
  const logLine = JSON.stringify(logEntry, null, 2) + "\n---\n";
  
  fs.appendFileSync(LLM_LOG_FILE, logLine, "utf-8");
  
  console.log(`[Logger] LLM response logged to ${LLM_LOG_FILE}`);
}

export function logVideoAnalysis(params: {
  videoId: string;
  duration: number;
  isYouTube: boolean;
  response: string;
  points?: any[];
  summary?: string;
}) {
  ensureLogDir();
  
  const logEntry = {
    logged_at: formatTimestamp(),
    endpoint: "analyze-video",
    video_id: params.videoId,
    duration: params.duration,
    is_youtube: params.isYouTube,
    raw_response_length: params.response.length,
    raw_response: params.response,
    detected_points_count: params.points?.length || 0,
    summary: params.summary || null,
  };
  
  const logLine = JSON.stringify(logEntry, null, 2) + "\n---\n";
  
  fs.appendFileSync(LLM_LOG_FILE, logLine, "utf-8");
  
  console.log(`[Logger] Video analysis logged to ${LLM_LOG_FILE}`);
}

export function logASRResult(params: {
  taskId: string;
  source: "youtube" | "local" | "url";
  status: "success" | "processing" | "failed";
  text?: string;
  utterancesCount?: number;
  duration?: number;
  errorCode?: string;
  errorMessage?: string;
}) {
  ensureLogDir();
  
  const logEntry = {
    logged_at: formatTimestamp(),
    endpoint: "doubao/asr",
    task_id: params.taskId,
    source: params.source,
    status: params.status,
    text_length: params.text?.length || 0,
    text: params.text || null,
    utterances_count: params.utterancesCount || 0,
    audio_duration_ms: params.duration || null,
    error_code: params.errorCode || null,
    error_message: params.errorMessage || null,
  };
  
  const logLine = JSON.stringify(logEntry, null, 2) + "\n---\n";
  
  fs.appendFileSync(LLM_LOG_FILE, logLine, "utf-8");
  
  console.log(`[Logger] ASR result logged to ${LLM_LOG_FILE}`);
}
