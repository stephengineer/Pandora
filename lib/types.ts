// Action types with descriptions for AI prompts
export const USER_ACTIONS = [
  { value: "ADD_TRANSITION", label: "TRANSITION", description: "Scene changes, cuts, fades, wipes, etc." },
  { value: "ADD_BROLL", label: "BROLL", description: "Points where supplementary footage would enhance the narrative." },
  { value: "OVERLAY", label: "OVERLAY", description: "Good moments to add text (e.g., introducing a speaker, key concept, new location, etc.)." },
  { value: "PAN_ZOOM", label: "PAN_ZOOM", description: "Static shots that would benefit from camera movement." },
  { value: "OTHER", label: "OTHER", description: "Other editing actions." },
] as const;

export type UserNextAction = (typeof USER_ACTIONS)[number]["value"];

export type TransitionType =
  | "Fade"
  | "Dissolve"
  | "Wipe right"
  | "Wipe left"
  | "Wipe up"
  | "Wipe down"
  | "Zoom in"
  | "Zoom out"
  | "Rotate"
  | "Other";

// Sound/Emotion options - edit this array to add/remove emotions
export const SFX_EMOTIONS = [
  "Cheers",
  "Funny",
  "Angry",
  "Tense",
  "Sad",
  "Nature",
  "Surprised",
  "Confident",
  "Serious",
  "Caring",
  "Frustrated",
  "Other",
] as const;

export type SfxEmotionType = (typeof SFX_EMOTIONS)[number];

export type PanZoomType =
  | "Pan to bottom right"
  | "Pan to bottom left"
  | "Pan to top right"
  | "Pan to top left"
  | "Zoom in"
  | "Zoom out"
  | "Pan right"
  | "Pan left";

export type BrollPositionType =
  | "Cutaway"
  | "Pip"
  | "Layout"
  | "As Transition"
  | "Montage"
  | "Other";

export type BrollPosition =
  | "Top Left"
  | "Middle Left"
  | "Bottom Left"
  | "Top"
  | "Center"
  | "Bottom"
  | "Top Right"
  | "Middle Right"
  | "Bottom Right";

export type OverlayPosition = BrollPosition | "Full Screen";

export type LayoutOrientation = "Vertical" | "Horizontal";

export type OverlayType = "Text" | "Sticker" | "Effect" | "Image" | "Other";

// Video-level editing style (split into two dimensions)
export type EditingIntensityType = "Heavy edit" | "Light edit"; // 重剪辑 / 轻剪辑
export type EditingConsistencyType = "Unified style" | "Diverse style"; // 剪辑手法统一 / 剪辑手法多样

export interface SfxEmotion {
  value: SfxEmotionType | "";
  otherText?: string | null; // Custom text when value is "Other"
}

export interface BrollEntry {
  keywords: string;
  position_type: BrollPositionType;
  position: BrollPosition | null;
  layout_orientation: LayoutOrientation | null;
}

export interface OverlayEntry {
  type: OverlayType;
  position: OverlayPosition;
  content: string;
}

export interface AIAnnotation {
  frame_desc_current: string;
  context: string;
  voiceover_asr: string;
  sfx_emotion: SfxEmotion;
  suggested_action?: UserNextAction;
  transition_type?: TransitionType | null;
  broll_keywords?: string | null;
  broll_position_type?: BrollPositionType | null;
  overlay_content?: string | null;
  pan_zoom_type?: PanZoomType | null;
}

export interface HumanAnnotation {
  user_next_action: UserNextAction[];
  brolls: BrollEntry[];
  overlays: OverlayEntry[];
  transition: {
    type: TransitionType;
    otherText: string | null;
  } | null;
  pan_zoom_type: PanZoomType | null;
  other_action_content: string | null;
  comment?: string; // Comment field
}

export interface AnnotationRecord {
  video_id: string;
  video_name: string;
  fps: number;
  t_sec: number;
  frame_index: number;
  ai: AIAnnotation;
  human: HumanAnnotation;
  created_at: string;
}

export interface VideoMetadata {
  video_id: string;
  name: string;
  fps: number;
  duration: number;
  file: File;
  url: string;
  youtube_url?: string | null; // YouTube URL if this is a YouTube video
}

export interface UserProfile {
  age_range?: string | null; // 年龄范围，如 "18-25", "26-35" 等
  gender?: string | null; // 性别，如 "Male", "Female", "Other" 等
  editing_intensity?: EditingIntensityType | null; // 重剪辑 / 轻剪辑
  editing_consistency?: EditingConsistencyType | null; // 剪辑手法统一 / 剪辑手法多样
}

export interface ExportData {
  schema: "video_annotation_v1";
  video: {
    video_id: string;
    name: string;
    fps: number;
    youtube_url?: string | null; // YouTube URL if this is a YouTube video
  };
  annotations: AnnotationRecord[];
  // Video-level metadata
  full_video_asr?: string | null; // 整个视频文件的 ASR (语音识别) - 纯文本
  full_video_asr_utterances?: Array<{
    text: string;
    start_time: number; // 毫秒
    end_time: number; // 毫秒
  }> | null; // 带时间戳的 ASR 分句
  full_video_summary?: string | null; // 整个视频内容的理解总结
  user_profile?: UserProfile | null; // 用户画像
}

// Constants for annotation options
export const TRANSITION_TYPES: TransitionType[] = [
  "Fade",
  "Dissolve",
  "Wipe right",
  "Wipe left",
  "Wipe up",
  "Wipe down",
  "Zoom in",
  "Zoom out",
  "Rotate",
  "Other",
];

export const PAN_ZOOM_TYPES: PanZoomType[] = [
  "Pan to bottom right",
  "Pan to bottom left",
  "Pan to top right",
  "Pan to top left",
  "Zoom in",
  "Zoom out",
  "Pan right",
  "Pan left",
];

export const BROLL_POSITION_TYPES: BrollPositionType[] = [
  "Cutaway",
  "Pip",
  "Layout",
  "As Transition",
  "Montage",
  "Other",
];

export const BROLL_POSITIONS: BrollPosition[] = [
  "Top Left",
  "Middle Left",
  "Bottom Left",
  "Top",
  "Center",
  "Bottom",
  "Top Right",
  "Middle Right",
  "Bottom Right",
];

// Position types that require a position parameter
export const BROLL_POSITION_TYPES_REQUIRING_POSITION: BrollPositionType[] = [
  "Pip",
  "Montage",
];

export const LAYOUT_ORIENTATIONS: LayoutOrientation[] = [
  "Vertical",
  "Horizontal",
];

export const OVERLAY_TYPES: OverlayType[] = [
  "Text",
  "Sticker",
  "Effect",
  "Image",
  "Other",
];

export const OVERLAY_POSITIONS: OverlayPosition[] = [
  "Top Left",
  "Middle Left",
  "Bottom Left",
  "Top",
  "Center",
  "Bottom",
  "Top Right",
  "Middle Right",
  "Bottom Right",
  "Full Screen",
];

export const TRANSITION_PARTIAL_MATCHES: Record<string, string> = {
  "fade": "Fade",
  "dissolve": "Dissolve",
  "wipe right": "Wipe right",
  "wipe left": "Wipe left",
  "wipe up": "Wipe up",
  "wipe down": "Wipe down",
  "zoom in": "Zoom in",
  "zoom out": "Zoom out",
  "rotate": "Rotate",
  "other": "Other",
};
