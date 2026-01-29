"use client";

import { useState, useRef, useEffect } from "react";
import { useAnnotationStore } from "@/store/annotationStore";
import { storage } from "@/lib/storage";
import type {
  ExportData,
  AnnotationRecord,
  EditingIntensityType,
  EditingConsistencyType,
} from "@/lib/types";

interface AnnotationListProps {
  onAnalyze?: () => void;
  isAnalyzing?: boolean;
  analysisProgress?: string;
}

export default function AnnotationList({ 
  onAnalyze, 
  isAnalyzing = false, 
  analysisProgress = "" 
}: AnnotationListProps) {
  const {
    currentVideo,
    annotations,
    loadAnnotation,
    setAnnotations,
    isExtractingASR,
    asrProgress,
    asrStatus,
    asrError,
  } = useAnnotationStore();
  const [lastExportedFile, setLastExportedFile] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [showJsonMenu, setShowJsonMenu] = useState(false);
  const [videoMetadata, setVideoMetadata] = useState<{
    full_video_asr?: string | null;
    full_video_summary?: string | null;
    user_profile?: {
      age_range?: string | null;
      gender?: string | null;
      editing_intensity?: EditingIntensityType | null;
      editing_consistency?: EditingConsistencyType | null;
    } | null;
  } | null>(null);
  const [showAsrTranscript, setShowAsrTranscript] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Format time display
  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const frames = Math.floor((seconds % 1) * (currentVideo?.fps || 30));
    return `${mins}:${secs.toString().padStart(2, "0")}.${frames
      .toString()
      .padStart(2, "0")}`;
  };

  // Export JSON
  const handleExport = async () => {
    if (!currentVideo) return;

    try {
      // Get current editing values
      const currentEditingIntensity = videoMetadata?.user_profile?.editing_intensity || null;
      const currentEditingConsistency = videoMetadata?.user_profile?.editing_consistency || null;
      
      // Update video metadata with current editing settings before export
      if (currentEditingIntensity !== null || currentEditingConsistency !== null) {
        await storage.updateVideoMetadata(currentVideo.video_id, {
          user_profile: {
            ...videoMetadata?.user_profile,
            editing_intensity: currentEditingIntensity,
            editing_consistency: currentEditingConsistency,
          },
        });
      }
      
      const data = await storage.exportAnnotations(currentVideo.video_id);
      if (data) {
        // Ensure user_profile includes editing settings
        if (data.user_profile) {
          data.user_profile.editing_intensity = currentEditingIntensity;
          data.user_profile.editing_consistency = currentEditingConsistency;
        }
        
        // Generate filename
        const date = new Date();
        const dateStr = date.toISOString().slice(0, 19).replace(/[:-]/g, "").replace("T", "_");
        const safeName = currentVideo.name.replace(/[^a-zA-Z0-9.-]/g, "_");
        const filename = `video_annotations_${safeName}_${dateStr}.json`;

        // Download file
        storage.downloadJSON(data, filename);
        
        // Save to localStorage as backup
        const cacheKey = `annotations_cache_${currentVideo.video_id}`;
        localStorage.setItem(cacheKey, JSON.stringify(data));
        
        setLastExportedFile(filename);
        setExportMessage(
          `File "${filename}" downloaded to your browser's default download folder.`
        );
        
        // Clear message after 5 seconds
        setTimeout(() => {
          setExportMessage(null);
        }, 5000);
      }
    } catch (error) {
      console.error("Export error:", error);
      setExportMessage("Export failed. Please try again.");
      setTimeout(() => {
        setExportMessage(null);
      }, 5000);
    }
  };
  
  // Handle editing settings change
  const handleEditingIntensityChange = async (value: EditingIntensityType | null) => {
    if (!currentVideo) return;
    try {
      await storage.updateVideoMetadata(currentVideo.video_id, {
        user_profile: {
          ...videoMetadata?.user_profile,
          editing_intensity: value,
        },
      });
      const metadata = await storage.getVideoMetadata(currentVideo.video_id);
      setVideoMetadata(metadata);
    } catch (error) {
      console.error("Failed to update editing intensity:", error);
    }
  };

  const handleEditingConsistencyChange = async (value: EditingConsistencyType | null) => {
    if (!currentVideo) return;
    try {
      await storage.updateVideoMetadata(currentVideo.video_id, {
        user_profile: {
          ...videoMetadata?.user_profile,
          editing_consistency: value,
        },
      });
      const metadata = await storage.getVideoMetadata(currentVideo.video_id);
      setVideoMetadata(metadata);
    } catch (error) {
      console.error("Failed to update editing consistency:", error);
    }
  };

  // Delete annotation
  const handleDelete = async (tSec: number) => {
    if (!currentVideo) return;

    if (!confirm("Are you sure you want to delete this annotation?")) return;

    try {
      await storage.deleteAnnotation(currentVideo.video_id, tSec);
      const updated = await storage.getAnnotations(currentVideo.video_id);
      setAnnotations(updated);
    } catch (error) {
      console.error("Delete error:", error);
      alert("Failed to delete annotation");
    }
  };

  // Import JSON
  const handleImport = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Reset file input
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }

    if (!currentVideo) {
      setImportMessage("Please upload a video first");
      setTimeout(() => setImportMessage(null), 5000);
      return;
    }

    try {
      // Read file
      const text = await file.text();
      const data: ExportData = JSON.parse(text);

      // Validate schema
      if (data.schema !== "video_annotation_v1") {
        throw new Error("Invalid JSON schema. Expected 'video_annotation_v1'");
      }

      // Validate structure
      if (!data.video || !data.annotations || !Array.isArray(data.annotations)) {
        throw new Error("Invalid JSON structure. Missing 'video' or 'annotations' field");
      }

      // Check if video matches (by video_id or name)
      const videoMatches = 
        data.video.video_id === currentVideo.video_id ||
        data.video.name === currentVideo.name;

      if (!videoMatches) {
        const confirmImport = confirm(
          `The JSON file is for video "${data.video.name}" (ID: ${data.video.video_id}), ` +
          `but current video is "${currentVideo.name}" (ID: ${currentVideo.video_id}).\n\n` +
          `Do you want to import anyway? The annotations will be associated with the current video.`
        );
        if (!confirmImport) {
          return;
        }
      }

      // Clear existing annotations for current video
      await storage.deleteAllAnnotations(currentVideo.video_id);

      // Import video-level metadata if present
      if (data.full_video_asr !== undefined || data.full_video_asr_utterances !== undefined || data.full_video_summary !== undefined || data.user_profile !== undefined || data.video.youtube_url !== undefined) {
        await storage.updateVideoMetadata(currentVideo.video_id, {
          full_video_asr: data.full_video_asr ?? null,
          full_video_asr_utterances: data.full_video_asr_utterances ?? null,
          full_video_summary: data.full_video_summary ?? null,
          user_profile: data.user_profile ?? null,
          youtube_url: data.video.youtube_url ?? null,
        });
      }

      // Import annotations (update video_id and video_name to match current video)
      let importedCount = 0;
      let skippedCount = 0;

      for (const annotation of data.annotations) {
        try {
          // Handle backward compatibility: convert old format to new format
          let aiAnnotation = annotation.ai;
          if (aiAnnotation) {
            // If old format has frame_desc_prev_1s or frame_desc_next_1s, convert to frame_desc_current
            if ('frame_desc_prev_1s' in aiAnnotation || 'frame_desc_next_1s' in aiAnnotation) {
              const prevDesc = (aiAnnotation as any).frame_desc_prev_1s || "";
              const nextDesc = (aiAnnotation as any).frame_desc_next_1s || "";
              const currentDesc = (aiAnnotation as any).frame_desc_current || "";
              
              // Combine descriptions or use current if available
              aiAnnotation = {
                ...aiAnnotation,
                frame_desc_current: currentDesc || `${prevDesc} → ${nextDesc}`.trim() || "",
              };
              
              // Remove old fields
              delete (aiAnnotation as any).frame_desc_prev_1s;
              delete (aiAnnotation as any).frame_desc_next_1s;
            }
            
            // Convert old summary_prev_10s to context (empty by default now)
            if ('summary_prev_10s' in aiAnnotation) {
              aiAnnotation = {
                ...aiAnnotation,
                context: (aiAnnotation as any).summary_prev_10s || "",
              };
              delete (aiAnnotation as any).summary_prev_10s;
            }
            
            // Ensure context field exists
            if (!('context' in aiAnnotation) && aiAnnotation) {
              (aiAnnotation as any).context = "";
            }
            
// Ensure sfx_emotion has correct format
            if (aiAnnotation.sfx_emotion) {
              const oldSfx = aiAnnotation.sfx_emotion as any;
              if (oldSfx.otherText !== undefined && oldSfx.value !== "Other") {
                // Remove otherText if value is not "Other"
                aiAnnotation.sfx_emotion = {
                  value: oldSfx.value || "",
                  otherText: oldSfx.value === "Other" ? (oldSfx.otherText || null) : null,
                };
              } else if (!oldSfx.otherText && oldSfx.value === "Other") {
                // Ensure otherText exists when value is "Other"
                aiAnnotation.sfx_emotion = {
                  value: "Other",
                  otherText: oldSfx.otherText || null,
                };
              }
            }
          }

          // Update annotation to match current video
          const updatedAnnotation: AnnotationRecord = {
            ...annotation,
            video_id: currentVideo.video_id,
            video_name: currentVideo.name,
            fps: currentVideo.fps, // Use current video's fps
            ai: aiAnnotation,
            // Ensure user_next_action is an array and handle all human annotation fields
            human: {
              ...annotation.human,
              user_next_action: Array.isArray(annotation.human.user_next_action)
                ? annotation.human.user_next_action
                : annotation.human.user_next_action
                ? [annotation.human.user_next_action]
                : [],
              // Backward compatibility: convert old broll_keywords string to brolls array
              brolls: annotation.human.brolls ?? (
                (annotation.human as any).broll_keywords
                  ? [{
                      keywords: (annotation.human as any).broll_keywords,
                      position_type: "Cutaway" as const,
                      position: null,
                      layout_orientation: null,
                    }]
                  : []
              ),
              // Backward compatibility: convert old text_overlay_content string to overlays array
              overlays: annotation.human.overlays ?? (
                (annotation.human as any).text_overlay_content
                  ? [{
                      type: "Text" as const,
                      position: "Bottom" as const,
                      content: (annotation.human as any).text_overlay_content,
                    }]
                  : []
              ),
              transition: annotation.human.transition ?? null,
              pan_zoom_type: annotation.human.pan_zoom_type ?? null,
              other_action_content: annotation.human.other_action_content ?? null,
              comment: annotation.human.comment ?? "",
            },
          };

          await storage.saveAnnotation(updatedAnnotation);
          importedCount++;
        } catch (error) {
          console.error("Error importing annotation:", error);
          skippedCount++;
        }
      }

      // Refresh annotation list
      const updated = await storage.getAnnotations(currentVideo.video_id);
      setAnnotations(updated);

      // Show success message
      if (skippedCount > 0) {
        setImportMessage(
          `Import completed: ${importedCount} annotations imported, ${skippedCount} skipped.`
        );
      } else {
        setImportMessage(
          `Successfully imported ${importedCount} annotation${importedCount !== 1 ? "s" : ""} from "${file.name}".`
        );
      }

      setTimeout(() => setImportMessage(null), 5000);
    } catch (error) {
      console.error("Import error:", error);
      setImportMessage(
        `Import failed: ${error instanceof Error ? error.message : "Unknown error"}`
      );
      setTimeout(() => setImportMessage(null), 5000);
    }
  };

  useEffect(() => {
    if (!currentVideo) {
      setVideoMetadata(null);
      return;
    }

    const loadMetadata = async () => {
      try {
        const metadata = await storage.getVideoMetadata(currentVideo.video_id);
        setVideoMetadata(metadata);
      } catch (error) {
        console.error("Failed to load video metadata:", error);
        setVideoMetadata(null);
      }
    };

    loadMetadata();
  }, [currentVideo, isExtractingASR]);

  // Close menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.json-menu')) {
        setShowJsonMenu(false);
      }
    };
    if (showJsonMenu) {
      window.addEventListener("click", handleClickOutside);
      return () => window.removeEventListener("click", handleClickOutside);
    }
  }, [showJsonMenu]);

  if (!currentVideo) {
    return (
      <div className="p-5 text-center">
        <div className="w-12 h-12 mx-auto mb-3 bg-[var(--surface-1)] rounded-xl flex items-center justify-center">
          <svg className="w-6 h-6 text-[var(--text-muted)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
          </svg>
        </div>
        <p className="text-sm text-[var(--text-tertiary)]">Upload a video to view annotations</p>
      </div>
    );
  }

  // Helper to get badge class for action type
  const getActionBadgeClass = (action: string) => {
    switch (action) {
      case "ADD_BROLL": return "badge-broll";
      case "ADD_TRANSITION": return "badge-transition";
      case "OVERLAY": return "badge-text-overlay";
      case "PAN_ZOOM": return "badge-pan-zoom";
      case "OTHER": return "badge-other";
      default: return "bg-[var(--surface-2)] text-[var(--text-secondary)]";
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[var(--background-panel)]">
      {/* Actions Section */}
      <div className="p-4 space-y-4">
        {/* AI Analyze Button */}
        {onAnalyze && (
          <button
            onClick={onAnalyze}
            disabled={isAnalyzing}
            className="w-full px-4 py-3 bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-[var(--background)] rounded-lg font-medium transition-all flex items-center justify-center gap-2 shadow-lg hover:shadow-glow disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:shadow-none"
          >
            {isAnalyzing ? (
              <>
                <div className="w-4 h-4 border-2 border-current/30 border-t-current rounded-full animate-spin" />
                <span className="text-sm">{analysisProgress || "Analyzing..."}</span>
              </>
            ) : (
              <>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
                <span className="text-sm">AI Analyze Video</span>
              </>
            )}
          </button>
        )}

        {/* Import/Export Buttons */}
        <div className="flex gap-2">
          <button
            onClick={handleImport}
            className="flex-1 px-3 py-2 bg-[var(--surface-1)] hover:bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-default)] rounded-md text-xs font-medium transition-all flex items-center justify-center gap-1.5"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
            </svg>
            Import
          </button>
          <button
            onClick={handleExport}
            className="flex-1 px-3 py-2 bg-[var(--surface-1)] hover:bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-default)] rounded-md text-xs font-medium transition-all flex items-center justify-center gap-1.5"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            Export
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileChange}
          className="hidden"
        />

        {/* Status Messages */}
        {exportMessage && (
          <div className={`p-3 rounded-lg text-sm animate-fade-in ${
            exportMessage.includes("failed")
              ? "bg-[var(--color-error-muted)] text-[var(--color-error)]"
              : "bg-[var(--color-success-muted)] text-[var(--color-success)]"
          }`}>
            {exportMessage}
          </div>
        )}

        {importMessage && (
          <div className={`p-3 rounded-lg text-sm animate-fade-in ${
            importMessage.includes("failed") || importMessage.includes("Error")
              ? "bg-[var(--color-error-muted)] text-[var(--color-error)]"
              : "bg-[var(--color-success-muted)] text-[var(--color-success)]"
          }`}>
            {importMessage}
          </div>
        )}

        {lastExportedFile && !exportMessage && (
          <div className="text-2xs text-[var(--text-muted)] truncate">
            Last: {lastExportedFile}
          </div>
        )}

        {/* Video Settings Card */}
        <div className="bg-[var(--surface-1)] rounded-lg border border-[var(--border-subtle)] overflow-hidden">
          <div className="px-3 py-2 border-b border-[var(--border-subtle)]">
            <span className="text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider">Video Settings</span>
          </div>
          <div className="p-3 space-y-3">
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1.5">Editing Intensity</label>
              <select
                value={videoMetadata?.user_profile?.editing_intensity || ""}
                onChange={(e) => {
                  const value = e.target.value as EditingIntensityType | "";
                  handleEditingIntensityChange(value || null);
                }}
                className="w-full px-3 py-2 bg-[var(--background-card)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] text-sm focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-primary-muted)] transition-all cursor-pointer"
              >
                <option value="">Not Selected</option>
                <option value="Heavy edit">Heavy edit</option>
                <option value="Light edit">Light edit</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1.5">Editing Consistency</label>
              <select
                value={videoMetadata?.user_profile?.editing_consistency || ""}
                onChange={(e) => {
                  const value = e.target.value as EditingConsistencyType | "";
                  handleEditingConsistencyChange(value || null);
                }}
                className="w-full px-3 py-2 bg-[var(--background-card)] text-[var(--text-primary)] rounded-md border border-[var(--border-default)] text-sm focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-primary-muted)] transition-all cursor-pointer"
              >
                <option value="">Not Selected</option>
                <option value="Unified style">Unified style</option>
                <option value="Diverse style">Diverse style</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* ASR Status Section */}
      {currentVideo && (
        <div className="px-4 pb-4">
          <div className={`rounded-lg border overflow-hidden ${
            asrStatus === "extracting" ? "border-[var(--color-info)]/30 bg-[var(--color-info-muted)]" :
            asrStatus === "success" ? "border-[var(--color-success)]/30 bg-[var(--color-success-muted)]" :
            asrStatus === "failed" ? "border-[var(--color-error)]/30 bg-[var(--color-error-muted)]" :
            "border-[var(--color-warning)]/30 bg-[var(--color-warning-muted)]"
          }`}>
            <div className="p-3">
              {asrStatus === "extracting" ? (
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 border-2 border-[var(--color-info)] border-t-transparent rounded-full animate-spin" />
                  <div>
                    <span className="text-sm font-medium text-[var(--color-info)]">Extracting transcript...</span>
                    <p className="text-xs text-[var(--text-tertiary)] mt-0.5">{asrProgress}</p>
                  </div>
                </div>
              ) : asrStatus === "success" && videoMetadata?.full_video_asr ? (
                <>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="status-dot status-dot-success" />
                      <span className="text-sm font-medium text-[var(--text-primary)]">Transcript Ready</span>
                    </div>
                    <button
                      onClick={() => setShowAsrTranscript(!showAsrTranscript)}
                      className="text-xs text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] transition-colors"
                    >
                      {showAsrTranscript ? "Hide" : "Show"}
                    </button>
                  </div>
                  {showAsrTranscript && (
                    <div className="mt-3 p-3 bg-[var(--background-card)] rounded-md text-xs text-[var(--text-secondary)] max-h-48 overflow-y-auto">
                      <p className="whitespace-pre-wrap leading-relaxed">{videoMetadata.full_video_asr}</p>
                    </div>
                  )}
                  <div className="text-2xs text-[var(--text-muted)] mt-2">
                    {videoMetadata.full_video_asr.length.toLocaleString()} characters
                  </div>
                </>
              ) : asrStatus === "failed" ? (
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="status-dot status-dot-error" />
                    <div>
                      <span className="text-sm font-medium text-[var(--color-error)]">Extraction Failed</span>
                      <p className="text-xs text-[var(--text-tertiary)] mt-0.5">{asrError || "Unknown error"}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      const event = new CustomEvent("retryAsrExtraction");
                      window.dispatchEvent(event);
                    }}
                    className="px-2.5 py-1 text-xs bg-[var(--color-error)]/20 hover:bg-[var(--color-error)]/30 text-[var(--color-error)] rounded-md transition-colors"
                  >
                    Retry
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <div className="status-dot status-dot-warning animate-pulse-subtle" />
                  <div>
                    <span className="text-sm font-medium text-[var(--color-warning)]">Pending</span>
                    <p className="text-xs text-[var(--text-tertiary)] mt-0.5">Waiting to extract transcript...</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Annotations List */}
      <div className="border-t border-[var(--border-subtle)]">
        <div className="px-4 py-3 flex items-center justify-between sticky top-0 bg-[var(--background-panel)] z-10">
          <span className="text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider">
            Annotations
          </span>
          <span className="text-xs text-[var(--text-muted)] tabular-nums">{annotations.length}</span>
        </div>

        {annotations.length === 0 ? (
          <div className="px-4 pb-4 text-center">
            <p className="text-sm text-[var(--text-muted)]">No annotations yet</p>
            <p className="text-xs text-[var(--text-muted)] mt-1">Use &quot;AI Analyze&quot; or click on timeline</p>
          </div>
        ) : (
          <div className="px-3 pb-3 space-y-2">
            {annotations.map((annotation, idx) => {
              const actions = Array.isArray(annotation.human.user_next_action)
                ? annotation.human.user_next_action
                : annotation.human.user_next_action
                  ? [annotation.human.user_next_action]
                  : [];

              return (
                <div
                  key={idx}
                  className="p-3 bg-[var(--surface-1)] hover:bg-[var(--surface-2)] rounded-lg cursor-pointer border border-transparent hover:border-[var(--accent-primary)]/30 transition-all group animate-fade-in"
                  onClick={() => loadAnnotation(annotation)}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center justify-center w-5 h-5 bg-[var(--accent-primary)] text-[var(--background)] text-2xs font-bold rounded">
                        {idx + 1}
                      </span>
                      <span className="font-mono text-sm text-[var(--accent-primary)] tabular-nums">
                        {formatTime(annotation.t_sec)}
                      </span>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(annotation.t_sec);
                      }}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--color-error)] hover:bg-[var(--color-error-muted)] rounded transition-all opacity-0 group-hover:opacity-100"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  </div>

                  {/* Action badges */}
                  <div className="flex flex-wrap gap-1 mb-2">
                    {actions.map((action, actionIdx) => (
                      <span key={actionIdx} className={`badge ${getActionBadgeClass(action)}`}>
                        {action.replace(/_/g, " ")}
                      </span>
                    ))}
                  </div>

                  {/* Details */}
                  <div className="space-y-1 text-xs text-[var(--text-tertiary)]">
                    {annotation.human.brolls && annotation.human.brolls.length > 0 && (
                      <div className="line-clamp-1">
                        <span className="text-[var(--text-muted)]">B-rolls:</span> {annotation.human.brolls.map(b => b.keywords).join("; ")}
                      </div>
                    )}
                    {annotation.human.transition && (
                      <div>
                        <span className="text-[var(--text-muted)]">Transition:</span> {annotation.human.transition.type}
                        {annotation.human.transition.otherText && ` (${annotation.human.transition.otherText})`}
                      </div>
                    )}
                    {annotation.human.overlays && annotation.human.overlays.length > 0 && (
                      <div className="line-clamp-1">
                        <span className="text-[var(--text-muted)]">Overlays:</span> {annotation.human.overlays.map(o => `${o.type}: ${o.content}`).join("; ")}
                      </div>
                    )}
                    {annotation.human.comment && (
                      <div className="line-clamp-1 italic">
                        <span className="text-[var(--text-muted)]">Note:</span> {annotation.human.comment}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
