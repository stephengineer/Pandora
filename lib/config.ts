export const APP_VERSION = "0.1.1";

export const DATA_VERSION = "0.1.0"; // Annotation schema version

export const AI_CONFIG = {
  gemini: {
    videoAnalysis: "gemini-3-pro-preview",
    frameAnalysis: "gemini-3-pro-preview",
    concurrency: 3,
  },
} as const;
