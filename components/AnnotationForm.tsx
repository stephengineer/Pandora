"use client";

import { useState, useEffect, useRef } from "react";
import { useAnnotationStore } from "@/store/annotationStore";
import type {
  UserNextAction,
  TransitionType,
  AIAnnotation,
  HumanAnnotation,
  SfxEmotionType,
  PanZoomType,
  BrollPositionType,
  BrollPosition,
  BrollEntry,
  LayoutOrientation,
  OverlayType,
  OverlayEntry,
  OverlayPosition,
} from "@/lib/types";
import {
  TRANSITION_TYPES,
  PAN_ZOOM_TYPES,
  BROLL_POSITION_TYPES,
  BROLL_POSITIONS,
  BROLL_POSITION_TYPES_REQUIRING_POSITION,
  LAYOUT_ORIENTATIONS,
  OVERLAY_TYPES,
  OVERLAY_POSITIONS,
  SFX_EMOTIONS,
} from "@/lib/types";
import { storage } from "@/lib/storage";
import { thumbnailExtractor } from "@/lib/thumbnailExtractor";

function formatTimeCode(seconds: number, fps: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const frames = Math.floor((seconds % 1) * fps);
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}:${frames.toString().padStart(2, "0")}`;
}

function parseTimeCode(timeCode: string, fps: number): number | null {
  const match = timeCode.match(/^(\d{1,2}):(\d{1,2}):(\d{1,2})$/);
  if (!match) return null;
  const mins = parseInt(match[1], 10);
  const secs = parseInt(match[2], 10);
  const frames = parseInt(match[3], 10);
  if (secs >= 60 || frames >= fps) return null;
  return mins * 60 + secs + frames / fps;
}

export default function AnnotationForm() {
  const {
    currentVideo,
    currentTime,
    setCurrentTime,
    fps,
    currentAnnotation,
    aiData,
    setAIData,
    setCurrentAnnotation,
    updateHumanAnnotation,
    updateAnnotationTime,
    resetForm,
    setAnnotations,
    annotations,
    isEditingExisting,
    setIsEditingExisting,
    loadAnnotation,
    originalAnnotationTime,
    setOriginalAnnotationTime,
  } = useAnnotationStore();

  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [timeCodeInput, setTimeCodeInput] = useState("");
  const [compareTimeInput, setCompareTimeInput] = useState("00:00:00");
  const [compareTime, setCompareTime] = useState(0);
  const lastLoadedTimeRef = useRef<number>(-1);

  // Initialize form data when time changes (but not when loading existing annotation)
  useEffect(() => {
    if (!currentVideo) {
      resetForm();
      return;
    }

    // Skip if we just loaded an annotation (to avoid clearing it)
    if (Math.abs(lastLoadedTimeRef.current - currentTime) < 0.01) {
      return;
    }

    // If we're editing an existing annotation, never clear the form when time changes
    // This allows users to edit the time point and move the playhead without losing their work
    // The marker position will only update when they save
    if (isEditingExisting && currentAnnotation) {
      // User is editing an existing annotation - don't interfere with their editing
      // Update lastLoadedTimeRef to prevent this effect from running again for the same time
      lastLoadedTimeRef.current = currentTime;
      return;
    }

    // Check if there's an annotation at current time
    const annotationAtTime = annotations.find(
      (ann) => Math.abs(ann.t_sec - currentTime) < 0.01
    );

    if (annotationAtTime) {
      // Auto-load annotation if found at this time
      lastLoadedTimeRef.current = currentTime;
      loadAnnotation(annotationAtTime);
    } else {
      // No annotation at this time - clear form
      // This happens when user clicks on timeline at a point without annotation
      lastLoadedTimeRef.current = currentTime;
      setIsEditingExisting(false);
      resetForm();
    }
  }, [currentVideo, currentTime, annotations, loadAnnotation, resetForm, setIsEditingExisting, isEditingExisting, currentAnnotation]);

  useEffect(() => {
    const time = currentAnnotation?.t_sec !== undefined ? currentAnnotation.t_sec : currentTime;
    setTimeCodeInput(formatTimeCode(time, fps));
  }, [currentAnnotation?.t_sec, currentTime, fps]);

  useEffect(() => {
    const defaultCompareTime = Math.max(0, currentTime - 1);
    setCompareTime(defaultCompareTime);
    setCompareTimeInput(formatTimeCode(defaultCompareTime, fps));
  }, [currentTime, fps]);

  // AI Fill
  const handleAIFill = async () => {
    if (!currentVideo || currentTime === undefined) {
      return;
    }

    setLoading(true);
    setErrors({});

    try {
      const video = document.querySelector("video") as HTMLVideoElement;
      let frameImageBase64: string | undefined;
      let prevCompareFrameImageBase64: string | undefined;

      if (video) {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(video, 0, 0);
          frameImageBase64 = canvas.toDataURL("image/jpeg", 0.8);
        }

        const videoSrc = currentVideo.url;
        if (videoSrc) {
          try {
            prevCompareFrameImageBase64 = await thumbnailExtractor.extractFrame(
              videoSrc,
              compareTime,
              video.videoWidth,
              video.videoHeight,
              'high'
            );
          } catch (error) {
            console.warn("Failed to extract compare frame:", error);
          }
        }
      }

      // Retrieve cached ASR data and Video Summary locally
      let localAsrText = "";
      let fullVideoSummary = "";
      try {
        const metadata = await storage.getVideoMetadata(currentVideo.video_id);
        
        if (metadata.full_video_summary) {
          fullVideoSummary = metadata.full_video_summary;
        }
        
        const utterances = metadata.full_video_asr_utterances;
        
        if (utterances && Array.isArray(utterances) && utterances.length > 0) {
          const timeMs = currentTime * 1000;
          const windowStart = timeMs - 2000;
          const windowEnd = timeMs + 3000;
          
          const matchingUtterances = utterances.filter((utterance: any) => {
            const start = utterance.start_time || 0;
            const end = utterance.end_time || 0;
            return (start < windowEnd && end > windowStart);
          });
          
          if (matchingUtterances.length > 0) {
            localAsrText = matchingUtterances.map((u: any) => u.text).join(" ");
          }
        }
      } catch (error) {
        console.warn("Failed to retrieve local metadata:", error);
      }

      const response = await fetch("/api/gemini/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          video_id: currentVideo.video_id,
          t_sec: currentTime,
          frame_image_base64: frameImageBase64,
          compare_frame_image_base64: prevCompareFrameImageBase64,
          compare_time: compareTime,
          full_video_summary: fullVideoSummary,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to fetch AI analysis");
      }

      const data: AIAnnotation = await response.json();
      
      if (localAsrText) {
        data.voiceover_asr = localAsrText;
      }
      
      setAIData(data);
      
      const suggestedActions: UserNextAction[] = [];
      if (data.transition_type) suggestedActions.push("ADD_TRANSITION");
      if (data.broll_keywords) suggestedActions.push("ADD_BROLL");
      if (data.overlay_content) suggestedActions.push("OVERLAY");
      if (data.pan_zoom_type) suggestedActions.push("PAN_ZOOM");
      if (suggestedActions.length === 0) suggestedActions.push("OTHER");
      
      const suggestedBrolls: BrollEntry[] = data.broll_keywords
        ? [{ 
            keywords: data.broll_keywords, 
            position_type: data.broll_position_type || "Cutaway", 
            position: null, 
            layout_orientation: null 
          }]
        : [];
      
      const suggestedOverlays: OverlayEntry[] = data.overlay_content
        ? [{ type: "Text", position: "Bottom", content: data.overlay_content }]
        : [];
      
      const humanAnnotation: HumanAnnotation = {
        user_next_action: suggestedActions,
        brolls: suggestedBrolls,
        transition: data.transition_type
          ? {
              type: data.transition_type,
              otherText: data.transition_type === "Other" ? null : null,
            }
          : null,
        overlays: suggestedOverlays,
        pan_zoom_type: data.pan_zoom_type || null,
        other_action_content: null,
      };
      
      const frameIndex = Math.floor(currentTime * fps);
      setCurrentAnnotation({
        video_id: currentVideo.video_id,
        video_name: currentVideo.name,
        fps,
        t_sec: currentTime,
        frame_index: frameIndex,
        ai: data,
        human: humanAnnotation,
        created_at: new Date().toISOString(),
      });
      
      setIsEditingExisting(false);
      setOriginalAnnotationTime(null);
      
      const record = {
        video_id: currentVideo.video_id,
        video_name: currentVideo.name,
        fps,
        t_sec: currentTime,
        frame_index: frameIndex,
        ai: data,
        human: humanAnnotation,
        created_at: new Date().toISOString(),
      };
      
      await storage.saveAnnotation(record);
      
      const updated = await storage.getAnnotations(currentVideo.video_id);
      setAnnotations(updated);
      
    } catch (error) {
      console.error("AI fill error:", error);
      setErrors({ ai: "AI fill failed, please try again" });
    } finally {
      setLoading(false);
    }
  };

  // Save annotation
  const handleSave = async () => {
    if (!currentVideo || currentTime === undefined) {
      return;
    }

    // Validation
    const newErrors: Record<string, string> = {};
    const human = currentAnnotation?.human;

    if (!human?.user_next_action || human.user_next_action.length === 0) {
      newErrors.user_next_action = "At least one action type is required";
    } else {
      if (human.user_next_action.includes("ADD_BROLL")) {
        if (!human.brolls || human.brolls.length === 0) {
          newErrors.brolls = "At least one B-roll entry is required when ADD_BROLL is selected";
        } else {
          for (let i = 0; i < human.brolls.length; i++) {
            const broll = human.brolls[i];
            if (!broll.keywords) {
              newErrors[`broll_${i}_keywords`] = "Keywords are required";
            }
            if (!broll.position_type) {
              newErrors[`broll_${i}_position_type`] = "Position type is required";
            }
            if (broll.position_type && BROLL_POSITION_TYPES_REQUIRING_POSITION.includes(broll.position_type) && !broll.position) {
              newErrors[`broll_${i}_position`] = "Position is required for this position type";
            }
            if (broll.position_type === "Layout" && !broll.layout_orientation) {
              newErrors[`broll_${i}_layout_orientation`] = "Orientation is required for Layout";
            }
          }
        }
      }
      if (
        human.user_next_action.includes("ADD_TRANSITION") &&
        (!human.transition?.type ||
          (human.transition.type === "Other" && !human.transition.otherText))
      ) {
        newErrors.transition = "Transition type is required when ADD_TRANSITION is selected (Other requires custom text)";
      }
      if (human.user_next_action.includes("OVERLAY")) {
        if (!human.overlays || human.overlays.length === 0) {
          newErrors.overlays = "At least one overlay entry is required when OVERLAY is selected";
        } else {
          for (let i = 0; i < human.overlays.length; i++) {
            const overlay = human.overlays[i];
            if (!overlay.type) {
              newErrors[`overlay_${i}_type`] = "Type is required";
            }
            if (!overlay.position) {
              newErrors[`overlay_${i}_position`] = "Position is required";
            }
            if (!overlay.content) {
              newErrors[`overlay_${i}_content`] = "Content is required";
            }
          }
        }
      }
      if (human.user_next_action.includes("PAN_ZOOM") && !human.pan_zoom_type) {
        newErrors.pan_zoom_type = "Pan&Zoom type is required when PAN_ZOOM is selected";
      }
      if (human.user_next_action.includes("OTHER") && !human.other_action_content) {
        newErrors.other_action_content = "Other action content is required when OTHER is selected";
      }
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    setErrors({});

    // Get the time to save - use currentAnnotation.t_sec if editing, otherwise currentTime
    const saveTime = isEditingExisting && currentAnnotation?.t_sec !== undefined
      ? currentAnnotation.t_sec
      : currentTime;
    const frameIndex = Math.floor(saveTime * fps);
    
    // Build annotation record
    const record = {
      video_id: currentVideo.video_id,
      video_name: currentVideo.name,
      fps,
      t_sec: saveTime,
      frame_index: frameIndex,
      ai: {
        frame_desc_current: aiData?.frame_desc_current || "",
        context: aiData?.context || "",
        voiceover_asr: aiData?.voiceover_asr || "",
        sfx_emotion: aiData?.sfx_emotion || { value: "", otherText: null },
      },
      human: human as HumanAnnotation,
      created_at: isEditingExisting && currentAnnotation?.created_at 
        ? currentAnnotation.created_at 
        : new Date().toISOString(),
    };

    try {
      // If editing existing annotation and time has changed, update the original annotation
      if (isEditingExisting && originalAnnotationTime !== null) {
        const oldTime = originalAnnotationTime;
        if (Math.abs(oldTime - saveTime) > 0.01) {
          // Time has changed, update the original annotation instead of creating new one
          await storage.updateAnnotationTime(
            currentVideo.video_id,
            oldTime,
            record
          );
        } else {
          // Time hasn't changed, just update normally
          await storage.saveAnnotation(record);
        }
      } else {
        // New annotation, save normally
        await storage.saveAnnotation(record);
      }
      
      // Refresh annotation list (this updates marker positions on timeline)
      const updated = await storage.getAnnotations(currentVideo.video_id);
      setAnnotations(updated);
      
      // Update currentAnnotation and originalAnnotationTime without moving playhead
      // The marker position has already been updated via setAnnotations above
      const savedAnnotation = updated.find(
        (ann) => Math.abs(ann.t_sec - saveTime) < 0.01
      );
      if (savedAnnotation) {
        // Update annotation in store without changing currentTime (playhead stays where user edited)
        setCurrentAnnotation({
          ...savedAnnotation,
          human: {
            ...savedAnnotation.human,
            user_next_action: Array.isArray(savedAnnotation.human.user_next_action)
              ? savedAnnotation.human.user_next_action
              : savedAnnotation.human.user_next_action
              ? [savedAnnotation.human.user_next_action]
              : [],
          },
        });
        setAIData(savedAnnotation.ai);
        setOriginalAnnotationTime(saveTime);
        setIsEditingExisting(true);
      } else {
        // Reset form if annotation not found
        resetForm();
        setIsEditingExisting(false);
      }
    } catch (error) {
      console.error("Save error:", error);
      setErrors({ save: "Save failed, please try again" });
    }
  };

  if (!currentVideo) {
    return (
      <div className="p-5 text-center">
        <div className="w-12 h-12 mx-auto mb-3 bg-[var(--surface-1)] rounded-xl flex items-center justify-center">
          <svg className="w-6 h-6 text-[var(--text-muted)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
          </svg>
        </div>
        <p className="text-sm text-[var(--text-tertiary)]">Load a video to edit annotations</p>
      </div>
    );
  }

  const human = currentAnnotation?.human || {
    user_next_action: [],
    brolls: [],
    overlays: [],
    transition: null,
    pan_zoom_type: null,
    other_action_content: null,
    comment: "",
  };

  // Ensure user_next_action is always an array (for backward compatibility)
  const userNextActions = Array.isArray(human.user_next_action)
    ? human.user_next_action
    : human.user_next_action
      ? [human.user_next_action]
      : [];
  
  // Ensure brolls is always an array (for backward compatibility)
  const brolls: BrollEntry[] = Array.isArray(human.brolls) ? human.brolls : [];
  
  // Ensure overlays is always an array (for backward compatibility)
  const overlays: OverlayEntry[] = Array.isArray(human.overlays) ? human.overlays : [];

  // Helper for action type styling
  const getActionStyle = (action: string) => {
    switch (action) {
      case "ADD_BROLL": return { bg: "bg-blue-500/10", border: "border-blue-500/30", text: "text-blue-400", dot: "bg-blue-500" };
      case "ADD_TRANSITION": return { bg: "bg-purple-500/10", border: "border-purple-500/30", text: "text-purple-400", dot: "bg-purple-500" };
      case "OVERLAY": return { bg: "bg-orange-500/10", border: "border-orange-500/30", text: "text-orange-400", dot: "bg-orange-500" };
      case "PAN_ZOOM": return { bg: "bg-cyan-500/10", border: "border-cyan-500/30", text: "text-cyan-400", dot: "bg-cyan-500" };
      case "OTHER": return { bg: "bg-green-500/10", border: "border-green-500/30", text: "text-green-400", dot: "bg-green-500" };
      default: return { bg: "bg-[var(--surface-1)]", border: "border-[var(--border-default)]", text: "text-[var(--text-primary)]", dot: "bg-[var(--text-muted)]" };
    }
  };

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden bg-[var(--background-panel)] w-full min-w-0">
      {/* AI Fill Button - Sticky Header */}
      <div className="p-4 sticky top-0 bg-[var(--background-panel)] border-b border-[var(--border-subtle)] z-10 space-y-3">
        <button
          onClick={handleAIFill}
          disabled={loading}
          className="w-full px-4 py-3 bg-gradient-to-r from-[var(--accent-primary)] to-amber-500 hover:from-[var(--accent-primary-hover)] hover:to-amber-400 text-[var(--background)] rounded-lg font-medium transition-all flex items-center justify-center gap-2 shadow-lg hover:shadow-glow disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? (
            <>
              <div className="w-4 h-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
              <span className="text-sm">Analyzing frame...</span>
            </>
          ) : (
            <>
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
              </svg>
              <span className="text-sm">AI Fill Form</span>
            </>
          )}
        </button>
        <div className="flex items-center gap-2">
          <span className="text-2xs text-[var(--text-muted)] whitespace-nowrap">Compare with frame at</span>
          <input
            type="text"
            value={compareTimeInput}
            onChange={(e) => setCompareTimeInput(e.target.value)}
            onBlur={() => {
              const parsed = parseTimeCode(compareTimeInput, fps);
              if (parsed !== null && parsed >= 0 && parsed <= (currentVideo?.duration || 0)) {
                setCompareTime(parsed);
                setCompareTimeInput(formatTimeCode(parsed, fps));
              } else {
                setCompareTimeInput(formatTimeCode(compareTime, fps));
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.currentTarget.blur();
              }
            }}
            className="w-20 px-2 py-1 bg-[var(--surface-1)] text-[var(--text-primary)] rounded border border-[var(--border-default)] text-xs font-mono text-center focus:border-[var(--accent-primary)] focus:ring-1 focus:ring-[var(--accent-primary-muted)] transition-all"
          />
        </div>
      </div>

      <div className="p-4 space-y-5">
        {/* Time Point Section - Only show when editing existing annotation */}
        {isEditingExisting && currentAnnotation && (
          <div className="bg-[var(--surface-1)] rounded-lg border border-[var(--border-subtle)] p-4">
            <div className="flex items-center gap-2 mb-3">
              <svg className="w-4 h-4 text-[var(--accent-primary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span className="text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider">Time Point</span>
              <span className="text-2xs text-[var(--text-muted)] ml-auto">MM:SS:FF</span>
            </div>
            <input
              type="text"
              value={timeCodeInput}
              onChange={(e) => {
                setTimeCodeInput(e.target.value);
              }}
              onBlur={() => {
                const parsed = parseTimeCode(timeCodeInput, fps);
                if (parsed !== null) {
                  const clampedTime = Math.max(0, Math.min(parsed, currentVideo?.duration || 0));
                  updateAnnotationTime(clampedTime);
                  setCurrentTime(clampedTime);
                  setTimeCodeInput(formatTimeCode(clampedTime, fps));
                } else {
                  const time = currentAnnotation?.t_sec !== undefined ? currentAnnotation.t_sec : currentTime;
                  setTimeCodeInput(formatTimeCode(time, fps));
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                }
              }}
              className="w-full px-3 py-2 bg-[var(--background-card)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] text-sm font-mono focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-primary-muted)] transition-all"
              placeholder="00:00:00"
            />
            <div className="flex items-center justify-between mt-2">
              <span className="text-2xs text-[var(--text-muted)] font-mono">
                Frame {Math.floor((currentAnnotation?.t_sec !== undefined ? currentAnnotation.t_sec : currentTime) * fps)}
              </span>
              <span className="text-2xs text-[var(--text-muted)]">
                {fps} fps
              </span>
            </div>
          </div>
        )}

        {/* AI Analysis Section */}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <svg className="w-4 h-4 text-[var(--text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
            <span className="text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider">AI Analysis</span>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1.5">Description</label>
              <textarea
                value={aiData?.frame_desc_current || ""}
                onChange={(e) =>
                  setAIData({ ...aiData, frame_desc_current: e.target.value })
                }
                className="w-full px-3 py-2 bg-[var(--surface-1)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] resize-y min-h-[60px] max-h-[150px] text-sm placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-primary-muted)] transition-all"
                placeholder="What's happening in this frame?"
                rows={2}
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1.5">Voiceover</label>
              <textarea
                value={aiData?.voiceover_asr || ""}
                onChange={(e) =>
                  setAIData({ ...aiData, voiceover_asr: e.target.value })
                }
                className="w-full px-3 py-2 bg-[var(--surface-1)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] resize-y min-h-[60px] max-h-[150px] text-sm placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-primary-muted)] transition-all"
                placeholder="Speech transcription"
                rows={2}
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1.5">Context</label>
              <textarea
                value={aiData?.context || ""}
                onChange={(e) =>
                  setAIData({ ...aiData, context: e.target.value })
                }
                className="w-full px-3 py-2 bg-[var(--surface-1)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] resize-y min-h-[60px] max-h-[150px] text-sm placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-primary-muted)] transition-all"
                placeholder="Add context about this moment"
                rows={2}
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1.5">Sound / Emotion</label>
              <select
                value={aiData?.sfx_emotion?.value || ""}
                onChange={(e) =>
                  setAIData({
                    ...aiData,
                    sfx_emotion: {
                      value: e.target.value as SfxEmotionType | "",
                      otherText: e.target.value === "Other" ? (aiData?.sfx_emotion?.otherText || "") : null,
                    },
                  })
                }
                className="w-full px-3 py-2 bg-[var(--surface-1)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] text-sm focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-primary-muted)] transition-all cursor-pointer"
              >
                <option value="">Select mood</option>
                {SFX_EMOTIONS.map((emotion) => (
                  <option key={emotion} value={emotion}>{emotion}</option>
                ))}
              </select>
              {aiData?.sfx_emotion?.value === "Other" && (
                <input
                  type="text"
                  value={aiData?.sfx_emotion?.otherText || ""}
                  onChange={(e) =>
                    setAIData({
                      ...aiData,
                      sfx_emotion: {
                        value: "Other",
                        otherText: e.target.value || null,
                      },
                    })
                  }
                  placeholder="Describe the emotion"
                  className="w-full px-3 py-2 bg-[var(--surface-1)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] text-sm mt-2 placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-primary-muted)] transition-all"
                />
              )}
            </div>
          </div>
        </div>

        {/* Divider */}
        <div className="border-t border-[var(--border-subtle)]" />

        {/* Human Annotation Section */}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <svg className="w-4 h-4 text-[var(--text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
            </svg>
            <span className="text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider">Edit Actions</span>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-2">
                Action Type <span className="text-[var(--color-error)]">*</span>
              </label>
              <div className="space-y-1.5">
                {(["ADD_BROLL", "ADD_TRANSITION", "OVERLAY", "PAN_ZOOM", "OTHER"] as UserNextAction[]).map((action) => {
                  const style = getActionStyle(action);
                  const isChecked = userNextActions.includes(action);
                  return (
                    <label
                      key={action}
                      className={`flex items-center gap-3 cursor-pointer p-2.5 rounded-lg border transition-all ${
                        isChecked
                          ? `${style.bg} ${style.border}`
                          : "border-transparent hover:bg-[var(--surface-1)]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => {
                          const newActions = e.target.checked
                            ? [...userNextActions, action]
                            : userNextActions.filter((a) => a !== action);
                          updateHumanAnnotation({
                            user_next_action: newActions,
                            brolls: newActions.includes("ADD_BROLL")
                              ? (brolls.length > 0 ? brolls : [{ keywords: "", position_type: "Cutaway", position: null, layout_orientation: null }])
                              : [],
                            transition: newActions.includes("ADD_TRANSITION")
                              ? human.transition || { type: "Fade" as TransitionType, otherText: null }
                              : null,
                            overlays: newActions.includes("OVERLAY")
                              ? (overlays.length > 0 ? overlays : [{ type: "Text", position: "Center", content: "" }])
                              : [],
                            pan_zoom_type: newActions.includes("PAN_ZOOM")
                              ? human.pan_zoom_type
                              : null,
                            other_action_content: newActions.includes("OTHER")
                              ? human.other_action_content
                              : null,
                          });
                        }}
                        className="sr-only"
                      />
                      <div className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-all ${
                        isChecked
                          ? `${style.dot} border-transparent`
                          : "border-[var(--border-strong)] bg-transparent"
                      }`}>
                        {isChecked && (
                          <svg className="w-2.5 h-2.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={4}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </div>
                      <span className={`text-sm font-medium ${isChecked ? style.text : "text-[var(--text-primary)]"}`}>
                        {action === "OVERLAY" ? "OVERLAY" : action.replace(/_/g, " ")}
                      </span>
                    </label>
                  );
                })}
              </div>
              {errors.user_next_action && (
                <p className="text-[var(--color-error)] text-xs mt-2 flex items-center gap-1">
                  <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
                  </svg>
                  {errors.user_next_action}
                </p>
              )}
            </div>

            {/* Conditional fields based on selected actions */}
            {userNextActions.includes("ADD_BROLL") && (
              <div className="mt-3 p-3 bg-blue-500/5 rounded-lg border border-blue-500/20 space-y-3 animate-fade-in">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-blue-400">B-roll Entries</span>
                  <button
                    type="button"
                    onClick={() => {
                      const newBrolls = [...brolls, { keywords: "", position_type: "Cutaway" as BrollPositionType, position: null, layout_orientation: null }];
                      updateHumanAnnotation({ brolls: newBrolls });
                    }}
                    className="text-xs px-2 py-1 bg-blue-500/20 hover:bg-blue-500/30 text-blue-400 rounded transition-colors"
                  >
                    + Add B-roll
                  </button>
                </div>
                {errors.brolls && (
                  <p className="text-[var(--color-error)] text-xs">{errors.brolls}</p>
                )}
                {brolls.map((broll, index) => (
                  <div key={index} className="p-3 bg-[var(--surface-1)] rounded-lg border border-[var(--border-subtle)] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-2xs text-[var(--text-muted)]">#{index + 1}</span>
                      {brolls.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const newBrolls = brolls.filter((_, i) => i !== index);
                            updateHumanAnnotation({ brolls: newBrolls });
                          }}
                          className="text-xs px-1.5 py-0.5 text-red-400 hover:bg-red-500/20 rounded transition-colors"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs text-[var(--text-secondary)] mb-1">
                        Keywords <span className="text-[var(--color-error)]">*</span>
                      </label>
                      <input
                        type="text"
                        value={broll.keywords}
                        onChange={(e) => {
                          const newBrolls = [...brolls];
                          newBrolls[index] = { ...broll, keywords: e.target.value };
                          updateHumanAnnotation({ brolls: newBrolls });
                        }}
                        placeholder="city, street, people..."
                        className="w-full px-2 py-1.5 bg-[var(--background-card)] text-[var(--text-primary)] rounded border border-[var(--border-default)] text-sm placeholder:text-[var(--text-muted)] focus:border-blue-500 focus:ring-1 focus:ring-blue-500/20 transition-all"
                      />
                      {errors[`broll_${index}_keywords`] && (
                        <p className="text-[var(--color-error)] text-xs mt-0.5">{errors[`broll_${index}_keywords`]}</p>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs text-[var(--text-secondary)] mb-1">
                        Position Type <span className="text-[var(--color-error)]">*</span>
                      </label>
                      <select
                        value={broll.position_type || ""}
                        onChange={(e) => {
                          const newPositionType = (e.target.value || "Cutaway") as BrollPositionType;
                          const newBrolls = [...brolls];
                          newBrolls[index] = {
                            ...broll,
                            position_type: newPositionType,
                            position: BROLL_POSITION_TYPES_REQUIRING_POSITION.includes(newPositionType) ? broll.position : null,
                            layout_orientation: newPositionType === "Layout" ? broll.layout_orientation : null,
                          };
                          updateHumanAnnotation({ brolls: newBrolls });
                        }}
                        className="w-full px-2 py-1.5 bg-[var(--background-card)] text-[var(--text-primary)] rounded border border-[var(--border-default)] text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500/20 transition-all cursor-pointer"
                      >
                        {BROLL_POSITION_TYPES.map((type) => (
                          <option key={type} value={type}>{type}</option>
                        ))}
                      </select>
                      {errors[`broll_${index}_position_type`] && (
                        <p className="text-[var(--color-error)] text-xs mt-0.5">{errors[`broll_${index}_position_type`]}</p>
                      )}
                    </div>
                    {broll.position_type && BROLL_POSITION_TYPES_REQUIRING_POSITION.includes(broll.position_type) && (
                      <div>
                        <label className="block text-xs text-[var(--text-secondary)] mb-1">
                          Position <span className="text-[var(--color-error)]">*</span>
                        </label>
                        <select
                          value={broll.position || ""}
                          onChange={(e) => {
                            const newBrolls = [...brolls];
                            newBrolls[index] = { ...broll, position: (e.target.value || null) as BrollPosition | null };
                            updateHumanAnnotation({ brolls: newBrolls });
                          }}
                          className="w-full px-2 py-1.5 bg-[var(--background-card)] text-[var(--text-primary)] rounded border border-[var(--border-default)] text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500/20 transition-all cursor-pointer"
                        >
                          <option value="">Select position</option>
                          {BROLL_POSITIONS.map((position) => (
                            <option key={position} value={position}>{position}</option>
                          ))}
                        </select>
                        {errors[`broll_${index}_position`] && (
                          <p className="text-[var(--color-error)] text-xs mt-0.5">{errors[`broll_${index}_position`]}</p>
                        )}
                      </div>
                    )}
                    {broll.position_type === "Layout" && (
                      <div>
                        <label className="block text-xs text-[var(--text-secondary)] mb-1">
                          Orientation <span className="text-[var(--color-error)]">*</span>
                        </label>
                        <select
                          value={broll.layout_orientation || ""}
                          onChange={(e) => {
                            const newBrolls = [...brolls];
                            newBrolls[index] = { ...broll, layout_orientation: (e.target.value || null) as LayoutOrientation | null };
                            updateHumanAnnotation({ brolls: newBrolls });
                          }}
                          className="w-full px-2 py-1.5 bg-[var(--background-card)] text-[var(--text-primary)] rounded border border-[var(--border-default)] text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500/20 transition-all cursor-pointer"
                        >
                          <option value="">Select orientation</option>
                          {LAYOUT_ORIENTATIONS.map((orientation) => (
                            <option key={orientation} value={orientation}>{orientation}</option>
                          ))}
                        </select>
                        {errors[`broll_${index}_layout_orientation`] && (
                          <p className="text-[var(--color-error)] text-xs mt-0.5">{errors[`broll_${index}_layout_orientation`]}</p>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {userNextActions.includes("ADD_TRANSITION") && (
              <div className="mt-3 p-3 bg-purple-500/5 rounded-lg border border-purple-500/20 animate-fade-in">
                <label className="block text-xs text-[var(--text-secondary)] mb-1.5">
                  Transition Type <span className="text-[var(--color-error)]">*</span>
                </label>
                <select
                  value={human.transition?.type || ""}
                  onChange={(e) =>
                    updateHumanAnnotation({
                      transition: {
                        type: e.target.value as TransitionType,
                        otherText: e.target.value === "Other" ? "" : null,
                      },
                    })
                  }
                  className="w-full px-3 py-2 bg-[var(--surface-1)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] text-sm focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 transition-all cursor-pointer"
                >
                  <option value="">Select type</option>
                  {TRANSITION_TYPES.map((type) => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
                {human.transition?.type === "Other" && (
                  <input
                    type="text"
                    value={human.transition.otherText || ""}
                    onChange={(e) =>
                      updateHumanAnnotation({
                        transition: { type: "Other", otherText: e.target.value || null },
                      })
                    }
                    placeholder="Custom transition name"
                    className="w-full px-3 py-2 bg-[var(--surface-1)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] text-sm mt-2 placeholder:text-[var(--text-muted)] focus:border-purple-500 focus:ring-2 focus:ring-purple-500/20 transition-all"
                  />
                )}
                {errors.transition && (
                  <p className="text-[var(--color-error)] text-xs mt-1">{errors.transition}</p>
                )}
              </div>
            )}

            {userNextActions.includes("OVERLAY") && (
              <div className="mt-3 p-3 bg-orange-500/5 rounded-lg border border-orange-500/20 space-y-3 animate-fade-in">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-orange-400">Overlay Entries</span>
                  <button
                    type="button"
                    onClick={() => {
                      const newOverlays = [...overlays, { type: "Text" as OverlayType, position: "Center" as BrollPosition, content: "" }];
                      updateHumanAnnotation({ overlays: newOverlays });
                    }}
                    className="text-xs px-2 py-1 bg-orange-500/20 hover:bg-orange-500/30 text-orange-400 rounded transition-colors"
                  >
                    + Add Overlay
                  </button>
                </div>
                {errors.overlays && (
                  <p className="text-[var(--color-error)] text-xs">{errors.overlays}</p>
                )}
                {overlays.map((overlay, index) => (
                  <div key={index} className="p-3 bg-[var(--surface-1)] rounded-lg border border-[var(--border-subtle)] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-2xs text-[var(--text-muted)]">#{index + 1}</span>
                      {overlays.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const newOverlays = overlays.filter((_, i) => i !== index);
                            updateHumanAnnotation({ overlays: newOverlays });
                          }}
                          className="text-xs px-1.5 py-0.5 text-red-400 hover:bg-red-500/20 rounded transition-colors"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs text-[var(--text-secondary)] mb-1">
                        Type <span className="text-[var(--color-error)]">*</span>
                      </label>
                      <select
                        value={overlay.type || ""}
                        onChange={(e) => {
                          const newOverlays = [...overlays];
                          newOverlays[index] = { ...overlay, type: e.target.value as OverlayType };
                          updateHumanAnnotation({ overlays: newOverlays });
                        }}
                        className="w-full px-2 py-1.5 bg-[var(--background-card)] text-[var(--text-primary)] rounded border border-[var(--border-default)] text-sm focus:border-orange-500 focus:ring-1 focus:ring-orange-500/20 transition-all cursor-pointer"
                      >
                        {OVERLAY_TYPES.map((type) => (
                          <option key={type} value={type}>{type}</option>
                        ))}
                      </select>
                      {errors[`overlay_${index}_type`] && (
                        <p className="text-[var(--color-error)] text-xs mt-0.5">{errors[`overlay_${index}_type`]}</p>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs text-[var(--text-secondary)] mb-1">
                        Position <span className="text-[var(--color-error)]">*</span>
                      </label>
                      <select
                        value={overlay.position || ""}
                        onChange={(e) => {
                          const newOverlays = [...overlays];
                          newOverlays[index] = { ...overlay, position: e.target.value as OverlayPosition };
                          updateHumanAnnotation({ overlays: newOverlays });
                        }}
                        className="w-full px-2 py-1.5 bg-[var(--background-card)] text-[var(--text-primary)] rounded border border-[var(--border-default)] text-sm focus:border-orange-500 focus:ring-1 focus:ring-orange-500/20 transition-all cursor-pointer"
                      >
                        {OVERLAY_POSITIONS.map((pos) => (
                          <option key={pos} value={pos}>{pos}</option>
                        ))}
                      </select>
                      {errors[`overlay_${index}_position`] && (
                        <p className="text-[var(--color-error)] text-xs mt-0.5">{errors[`overlay_${index}_position`]}</p>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs text-[var(--text-secondary)] mb-1">
                        Content <span className="text-[var(--color-error)]">*</span>
                      </label>
                      <input
                        type="text"
                        value={overlay.content}
                        onChange={(e) => {
                          const newOverlays = [...overlays];
                          newOverlays[index] = { ...overlay, content: e.target.value };
                          updateHumanAnnotation({ overlays: newOverlays });
                        }}
                        placeholder="Enter content..."
                        className="w-full px-2 py-1.5 bg-[var(--background-card)] text-[var(--text-primary)] rounded border border-[var(--border-default)] text-sm placeholder:text-[var(--text-muted)] focus:border-orange-500 focus:ring-1 focus:ring-orange-500/20 transition-all"
                      />
                      {errors[`overlay_${index}_content`] && (
                        <p className="text-[var(--color-error)] text-xs mt-0.5">{errors[`overlay_${index}_content`]}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {userNextActions.includes("PAN_ZOOM") && (
              <div className="mt-3 p-3 bg-cyan-500/5 rounded-lg border border-cyan-500/20 animate-fade-in">
                <label className="block text-xs text-[var(--text-secondary)] mb-1.5">
                  Pan & Zoom Type <span className="text-[var(--color-error)]">*</span>
                </label>
                <select
                  value={human.pan_zoom_type || ""}
                  onChange={(e) =>
                    updateHumanAnnotation({
                      pan_zoom_type: (e.target.value || null) as PanZoomType | null,
                    })
                  }
                  className="w-full px-3 py-2 bg-[var(--surface-1)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] text-sm focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20 transition-all cursor-pointer"
                >
                  <option value="">Select type</option>
                  {PAN_ZOOM_TYPES.map((type) => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
                {errors.pan_zoom_type && (
                  <p className="text-[var(--color-error)] text-xs mt-1">{errors.pan_zoom_type}</p>
                )}
              </div>
            )}

            {userNextActions.includes("OTHER") && (
              <div className="mt-3 p-3 bg-green-500/5 rounded-lg border border-green-500/20 animate-fade-in">
                <label className="block text-xs text-[var(--text-secondary)] mb-1.5">
                  Action Description <span className="text-[var(--color-error)]">*</span>
                </label>
                <input
                  type="text"
                  value={human.other_action_content || ""}
                  onChange={(e) =>
                    updateHumanAnnotation({ other_action_content: e.target.value })
                  }
                  placeholder="Describe the action"
                  className="w-full px-3 py-2 bg-[var(--surface-1)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] text-sm placeholder:text-[var(--text-muted)] focus:border-green-500 focus:ring-2 focus:ring-green-500/20 transition-all"
                />
                {errors.other_action_content && (
                  <p className="text-[var(--color-error)] text-xs mt-1">{errors.other_action_content}</p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Comment Section */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <svg className="w-4 h-4 text-[var(--text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z" />
            </svg>
            <span className="text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider">Notes</span>
          </div>
          <textarea
            value={human.comment || ""}
            onChange={(e) =>
              updateHumanAnnotation({ comment: e.target.value })
            }
            className="w-full px-3 py-2 bg-[var(--surface-1)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] resize-y min-h-[60px] max-h-[120px] text-sm placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-primary-muted)] transition-all"
            placeholder="Add notes about this annotation..."
            rows={2}
          />
        </div>

        {/* Save Button */}
        <div className="pt-2">
          <button
            id="save-annotation-btn"
            onClick={handleSave}
            className="w-full px-4 py-3 bg-[var(--surface-2)] hover:bg-[var(--surface-3)] text-[var(--text-primary)] rounded-lg font-medium transition-all border border-[var(--border-default)] hover:border-[var(--border-strong)] flex items-center justify-center gap-2"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
            <span className="text-sm">Save Annotation</span>
            <kbd className="ml-2 px-1.5 py-0.5 bg-[var(--surface-1)] rounded text-2xs text-[var(--text-muted)] font-mono">S</kbd>
          </button>
          {(errors.save || errors.ai) && (
            <p className="text-[var(--color-error)] text-xs mt-2 flex items-center gap-1">
              <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
              </svg>
              {errors.save || errors.ai}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
