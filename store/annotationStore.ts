import { create } from "zustand";
import type {
  VideoMetadata,
  AnnotationRecord,
  AIAnnotation,
  HumanAnnotation,
  UserNextAction,
} from "@/lib/types";

interface AnnotationState {
  // Current video
  currentVideo: VideoMetadata | null;
  currentTime: number; // Current playback time (seconds)
  isPlaying: boolean;
  fps: number;

  // Annotation related
  currentAnnotation: Partial<AnnotationRecord> | null;
  annotations: AnnotationRecord[];
  aiData: Partial<AIAnnotation> | null;
  isEditingExisting: boolean; // Whether currently editing an existing annotation
  originalAnnotationTime: number | null; // Original time when loading annotation (for updating)

  // Timeline zoom
  timelineZoom: number; // Pixels per second (default: 100)
  timelineScrollLeft: number; // Scroll position for timeline

  // Panel widths (in pixels)
  leftPanelWidth: number; // Library panel width (px)
  rightPanelWidth: number; // Annotation panel width (px)
  
  // Panel visibility
  leftPanelVisible: boolean;
  rightPanelVisible: boolean;

  isExtractingASR: boolean;
  asrProgress: string;
  asrStatus: "idle" | "extracting" | "success" | "failed" | "missing"; // ASR extraction status
  asrError: string | null; // Error message if extraction failed

  setCurrentVideo: (video: VideoMetadata | null) => void;
  setCurrentTime: (time: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setFps: (fps: number) => void;
  setCurrentAnnotation: (annotation: Partial<AnnotationRecord> | null) => void;
  setAnnotations: (annotations: AnnotationRecord[]) => void;
  setAIData: (data: Partial<AIAnnotation> | null) => void;
  updateHumanAnnotation: (data: Partial<HumanAnnotation>) => void;
  updateAnnotationTime: (time: number) => void;
  resetForm: () => void;
  loadAnnotation: (annotation: AnnotationRecord) => void;
  setTimelineZoom: (zoom: number) => void;
  setTimelineScrollLeft: (scroll: number) => void;
  setIsEditingExisting: (editing: boolean) => void;
  setLeftPanelWidth: (width: number) => void;
  setRightPanelWidth: (width: number) => void;
  setLeftPanelVisible: (visible: boolean) => void;
  setRightPanelVisible: (visible: boolean) => void;
  setOriginalAnnotationTime: (time: number | null) => void;
  
  setIsExtractingASR: (isExtracting: boolean) => void;
  setAsrProgress: (progress: string) => void;
  setAsrStatus: (status: "idle" | "extracting" | "success" | "failed" | "missing") => void;
  setAsrError: (error: string | null) => void;
}

export const useAnnotationStore = create<AnnotationState>((set) => ({
  currentVideo: null,
  currentTime: 0,
  isPlaying: false,
  fps: 30,

  currentAnnotation: null,
  annotations: [],
  aiData: null,
  isEditingExisting: false,
  originalAnnotationTime: null,
  
  isExtractingASR: false,
  asrProgress: "",
  asrStatus: "idle",
  asrError: null,

  timelineZoom: 50, // pixels per second (default, will auto-adjust based on video duration)
  timelineScrollLeft: 0,

  // Panel widths in pixels (default: 300px left, 400px right)
  leftPanelWidth: 300,
  rightPanelWidth: 400,
  
  // Panel visibility (default: both visible)
  leftPanelVisible: true,
  rightPanelVisible: true,

  setCurrentVideo: (video) =>
    set({ 
      currentVideo: video, 
      currentTime: 0, 
      isPlaying: false,
      timelineScrollLeft: 0, // Reset scroll when switching videos
    }),

  setCurrentTime: (time) => set({ currentTime: time }),

  setIsPlaying: (playing) => set({ isPlaying: playing }),

  setFps: (fps) => set({ fps }),

  setCurrentAnnotation: (annotation) => set({ currentAnnotation: annotation }),

  setAnnotations: (annotations) => set({ annotations }),

  setAIData: (data) => set({ aiData: data }),

  updateHumanAnnotation: (data) =>
    set((state) => ({
      currentAnnotation: {
        ...state.currentAnnotation,
        human: {
          ...state.currentAnnotation?.human,
          ...data,
        } as HumanAnnotation,
      },
    })),
  
  // Update annotation time
  updateAnnotationTime: (time: number) =>
    set((state) => ({
      currentAnnotation: state.currentAnnotation
        ? {
            ...state.currentAnnotation,
            t_sec: time,
            frame_index: Math.floor(time * state.fps),
          }
        : null,
    })),

  resetForm: () =>
    set({
      currentAnnotation: null,
      aiData: null,
      isEditingExisting: false,
      originalAnnotationTime: null,
    }),

  loadAnnotation: (annotation) =>
    set({
      currentAnnotation: {
        ...annotation,
        human: {
          ...annotation.human,
          // Ensure user_next_action is always an array (for backward compatibility)
          user_next_action: Array.isArray(annotation.human.user_next_action)
            ? annotation.human.user_next_action
            : annotation.human.user_next_action
            ? [annotation.human.user_next_action]
            : [],
        },
      },
      aiData: annotation.ai,
      currentTime: annotation.t_sec,
      isEditingExisting: true,
      originalAnnotationTime: annotation.t_sec, // Save original time for updating
    }),
  
  setOriginalAnnotationTime: (time) => set({ originalAnnotationTime: time }),

  setTimelineZoom: (zoom) => set({ timelineZoom: Math.max(1, Math.min(1000, zoom)) }),

  setTimelineScrollLeft: (scroll) => set({ timelineScrollLeft: scroll }),

  setIsEditingExisting: (editing) => set({ isEditingExisting: editing }),

  setLeftPanelWidth: (width) => set({ leftPanelWidth: Math.max(250, Math.min(400, width)) }),

  setRightPanelWidth: (width) => set({ rightPanelWidth: Math.max(300, Math.min(600, width)) }),

  setLeftPanelVisible: (visible) => set({ leftPanelVisible: visible }),

  setRightPanelVisible: (visible) => set({ rightPanelVisible: visible }),
  
  setIsExtractingASR: (isExtracting) => set({ isExtractingASR: isExtracting }),
  
  setAsrProgress: (progress) => set({ asrProgress: progress }),
  
  setAsrStatus: (status) => set({ asrStatus: status }),
  
  setAsrError: (error) => set({ asrError: error }),
}));
