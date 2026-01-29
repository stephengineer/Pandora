"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { useAnnotationStore } from "@/store/annotationStore";
import { storage } from "@/lib/storage";
import VideoPlayer from "@/components/VideoPlayer";
import TimelineBar from "@/components/TimelineBar";
import AnnotationForm from "@/components/AnnotationForm";
import AnnotationList from "@/components/AnnotationList";
import Resizer from "@/components/Resizer";
import type { VideoMetadata } from "@/lib/types";
import { thumbnailExtractor } from "@/lib/thumbnailExtractor";
import { AI_CONFIG, APP_VERSION, DATA_VERSION } from "@/lib/config";

export default function Home() {
  const {
    currentVideo,
    setCurrentVideo,
    setCurrentTime,
    setIsPlaying,
    setAnnotations,
    fps,
    setFps,
    leftPanelWidth,
    rightPanelWidth,
    setLeftPanelWidth,
    setRightPanelWidth,
    leftPanelVisible,
    rightPanelVisible,
    setLeftPanelVisible,
    setRightPanelVisible,
    resetForm,
    isExtractingASR,
    asrProgress,
    setIsExtractingASR,
    setAsrProgress,
    setAsrStatus,
    setAsrError,
  } = useAnnotationStore();
  const [assets, setAssets] = useState<VideoMetadata[]>([]);
  const [initialized, setInitialized] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState<string>("");
  const [downloadYoutubeUrl, setDownloadYoutubeUrl] = useState<string>("");
  const [showDownloadInput, setShowDownloadInput] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [showYouTubeMenu, setShowYouTubeMenu] = useState(false);
  const [showVideoMenu, setShowVideoMenu] = useState(false);
  const [bottomPanelHeight, setBottomPanelHeight] = useState(250);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Initialize storage and load panel widths from localStorage
  useEffect(() => {
    const init = async () => {
      try {
        await storage.init();
        const videos = await storage.getAllVideos();
        setAssets(videos);
        
        // Load panel widths from localStorage
        const savedLeftWidth = localStorage.getItem("leftPanelWidth");
        const savedRightWidth = localStorage.getItem("rightPanelWidth");
        const savedBottomHeight = localStorage.getItem("bottomPanelHeight");
        
        if (savedLeftWidth) setLeftPanelWidth(parseFloat(savedLeftWidth));
        if (savedRightWidth) setRightPanelWidth(parseFloat(savedRightWidth));
        if (savedBottomHeight) setBottomPanelHeight(parseFloat(savedBottomHeight));
        
        setInitialized(true);
      } catch (error) {
        console.error("Storage init error:", error);
        setInitialized(true);
      }
    };
    init();
  }, [setLeftPanelWidth, setRightPanelWidth]);

  // Save panel widths to localStorage when they change
  useEffect(() => {
    if (initialized) {
      localStorage.setItem("leftPanelWidth", leftPanelWidth.toString());
      localStorage.setItem("rightPanelWidth", rightPanelWidth.toString());
      localStorage.setItem("bottomPanelHeight", bottomPanelHeight.toString());
    }
  }, [leftPanelWidth, rightPanelWidth, bottomPanelHeight, initialized]);

  // Auto-download YouTube video when a valid URL is entered
  useEffect(() => {
    if (!downloadYoutubeUrl.trim() || downloading) return;

    // Validate YouTube URL format
    const youtubeRegex = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/;
    const match = downloadYoutubeUrl.trim().match(youtubeRegex);
    
    if (match) {
      // Valid YouTube URL detected, trigger download after a short delay
      // This allows the user to see the URL before download starts
      const timer = setTimeout(() => {
        setShowYouTubeMenu(false); // Close menu when download starts
        handleDownloadYouTube();
      }, 300);
      
      return () => clearTimeout(timer);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [downloadYoutubeUrl, downloading]);

  const blobUrlsRef = useRef<Set<string>>(new Set());

  // Track URLs whenever assets change
  useEffect(() => {
    assets.forEach(video => {
      if (video.url && video.url.startsWith('blob:')) {
        blobUrlsRef.current.add(video.url);
      }
    });
  }, [assets]);

  // Cleanup on unmount
  useEffect(() => {
    const blobUrls = blobUrlsRef.current;
    return () => {
      blobUrls.forEach(url => {
        URL.revokeObjectURL(url);
      });
      blobUrls.clear();
    };
  }, []);

  // Handle file upload
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file type
    const validTypes = ["video/mp4", "video/quicktime", "video/webm"];
    if (!validTypes.includes(file.type)) {
      alert("Please upload MP4, MOV, or WebM video files");
      return;
    }

    // 创建视频 URL
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.src = url;

    video.addEventListener("loadedmetadata", async () => {
      const videoId = `video_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      const metadata: VideoMetadata = {
        video_id: videoId,
        name: file.name,
        fps: 30, // 默认 30fps，用户可以修改
        duration: video.duration,
        file,
        url,
      };

      try {
        await storage.saveVideo(metadata);
        setAssets([...assets, metadata]);
        setCurrentVideo(metadata);
        setFps(30);
      } catch (error) {
        console.error("Save video error:", error);
        alert("Failed to save video");
      }
    });

    video.addEventListener("error", () => {
      alert("Failed to load video file");
      URL.revokeObjectURL(url);
    });
  };

  // Select video
  const handleSelectVideo = (video: VideoMetadata) => {
    setCurrentVideo(video);
    setFps(video.fps);
  };

  // Download video to local folder
  const handleDownloadVideo = async (video: VideoMetadata) => {
    try {
      // Create a download link
      const url = URL.createObjectURL(video.file);
      const a = document.createElement("a");
      a.href = url;
      a.download = video.name || `video_${video.video_id}.mp4`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error("Download video error:", error);
      alert("Failed to download video");
    }
  };

  // Download YouTube video and upload it
  const handleDownloadYouTube = async () => {
    if (!downloadYoutubeUrl.trim()) {
      return; // Silent return for auto-download trigger
    }

    // Validate YouTube URL format
    const youtubeRegex = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/;
    const match = downloadYoutubeUrl.trim().match(youtubeRegex);
    
    if (!match) {
      // Only show alert if user manually entered an invalid URL
      return;
    }

    const videoId = match[1];
    setDownloading(true);

    try {
      // Call API to download YouTube video
      const response = await fetch("/api/youtube/download", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          youtube_url: downloadYoutubeUrl.trim(),
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || "Download failed");
      }

      const data = await response.json();

      // Check if download is actually implemented
      if (response.status === 501) {
        alert(
          "YouTube download feature requires server-side setup with yt-dlp.\n\n" +
          "Please install yt-dlp on your server to enable this feature.\n\n" +
          "Alternatively, you can:\n" +
          "1. Download the video manually\n" +
          "2. Use the 'Upload Video' button to upload it"
        );
        setDownloading(false);
        setDownloadYoutubeUrl("");
        setShowDownloadInput(false);
        return;
      }

      // If download is successful, convert base64 to File and process it
      if (data.video_data && data.mime_type && data.filename) {
        // Convert base64 to blob
        const binaryString = atob(data.video_data);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
          bytes[i] = binaryString.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: data.mime_type });
        const file = new File([blob], data.filename, { type: data.mime_type });

        // Process the downloaded file as if it was uploaded
        const url = URL.createObjectURL(file);
        const video = document.createElement("video");
        video.src = url;

        video.addEventListener("loadedmetadata", async () => {
          const videoId = `video_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
          const metadata: VideoMetadata = {
            video_id: videoId,
            name: file.name,
            fps: 30, // 默认 30fps，用户可以修改
            duration: video.duration,
            file,
            url,
            youtube_url: downloadYoutubeUrl.trim(), // Save YouTube URL for reference
          };

          try {
            // Clear thumbnails for all old videos to make room for new video thumbnails
            const { thumbnailExtractor } = await import("@/lib/thumbnailExtractor");
            // Clear cache for all existing videos
            for (const oldVideo of assets) {
              thumbnailExtractor.clearCacheForVideo(oldVideo.url);
            }
            // Also clear current video if it exists
            if (currentVideo) {
              thumbnailExtractor.clearCacheForVideo(currentVideo.url);
            }
            
            await storage.saveVideo(metadata);
            setAssets([...assets, metadata]);
            setCurrentVideo(metadata);
            setFps(30);
            setDownloadYoutubeUrl("");
            setShowDownloadInput(false);
            alert(`YouTube video "${data.filename}" downloaded and uploaded successfully!`);
          } catch (error) {
            console.error("Save video error:", error);
            alert("Failed to save downloaded video");
          } finally {
            setDownloading(false);
          }
        });

        video.addEventListener("error", () => {
          alert("Failed to load downloaded video file");
          URL.revokeObjectURL(url);
          setDownloading(false);
        });
      } else {
        throw new Error("Invalid response format from download API");
      }
    } catch (error) {
      console.error("YouTube download error:", error);
      alert(`Download failed: ${error instanceof Error ? error.message : "Unknown error"}`);
      setDownloading(false);
    }
  };

  // AI Analyze entire video
  const handleAnalyzeVideo = async () => {
    if (!currentVideo || !videoRef.current) {
      alert("Please select a video first");
      return;
    }

    const video = videoRef.current;
    if (video.readyState < 2) {
      alert("Please wait for video to load");
      return;
    }

    // Clear all existing annotations and metadata before analysis (no caching)
    setAnalyzing(true);
    setAnalysisProgress("Clearing previous analysis...");
    try {
      await storage.deleteAllAnnotations(currentVideo.video_id);
      await storage.updateVideoMetadata(currentVideo.video_id, {
        full_video_summary: null,
        full_video_asr: null,
        full_video_asr_utterances: null,
      });
      setAnnotations([]);
      resetForm();
    } catch (error) {
      console.error("Error clearing previous analysis:", error);
    }

    setAnalysisProgress("Preparing video for analysis...");

    try {
      // Check if this is a YouTube video that needs to be downloaded first
      let videoFile = currentVideo.file;
      let videoToAnalyze = currentVideo;
      
      if (currentVideo.youtube_url && (!currentVideo.file || currentVideo.file.size === 0)) {
        // YouTube video not downloaded yet, download it first
        setAnalysisProgress("Downloading YouTube video...");
        
        try {
          const downloadResponse = await fetch("/api/youtube/download", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              youtube_url: currentVideo.youtube_url,
            }),
          });

          if (!downloadResponse.ok) {
            const errorData = await downloadResponse.json().catch(() => ({}));
            throw new Error(errorData.error || "YouTube download failed");
          }

          const downloadData = await downloadResponse.json();
          
          if (!downloadData.video_data || !downloadData.mime_type || !downloadData.filename) {
            throw new Error("Invalid download response: missing video data");
          }

          // Convert base64 to File
          const binaryString = atob(downloadData.video_data);
          const bytes = new Uint8Array(binaryString.length);
          for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
          }
          const blob = new Blob([bytes], { type: downloadData.mime_type });
          const file = new File([blob], downloadData.filename, { type: downloadData.mime_type });

          // Create blob URL for the downloaded video
          const url = URL.createObjectURL(file);
          const tempVideo = document.createElement("video");
          tempVideo.src = url;

          await new Promise<void>((resolve, reject) => {
            tempVideo.addEventListener("loadedmetadata", async () => {
              try {
                // Update video metadata with downloaded file
                const updatedMetadata: VideoMetadata = {
                  ...currentVideo,
                  file,
                  url,
                  duration: tempVideo.duration,
                };

                // Save to storage (this will store the File object, not the URL)
                await storage.saveVideo(updatedMetadata);
                
                // Reload from storage to get the new blob URL created by storage
                const reloadedVideo = await storage.getVideo(updatedMetadata.video_id);
                if (!reloadedVideo) {
                  throw new Error("Failed to reload video from storage");
                }
                
                // Update assets list - add if not exists, update if exists
                const existingIndex = assets.findIndex(v => v.video_id === updatedMetadata.video_id);
                const updatedAssets = existingIndex >= 0
                  ? assets.map(v => v.video_id === updatedMetadata.video_id ? reloadedVideo : v)
                  : [...assets, reloadedVideo];
                setAssets(updatedAssets);
                
                // Update current video with the reloaded one (which has a valid blob URL)
                setCurrentVideo(reloadedVideo);
                videoToAnalyze = reloadedVideo;
                videoFile = reloadedVideo.file;
                
                // Clean up temp video element and old URL
                tempVideo.src = "";
                tempVideo.load();
                URL.revokeObjectURL(url);
                resolve();
              } catch (error) {
                reject(error);
              }
            });
            
            tempVideo.addEventListener("error", () => {
              reject(new Error("Failed to load downloaded video"));
            });
          });
        } catch (error) {
          console.error("YouTube download error:", error);
          alert(`Failed to download YouTube video: ${error instanceof Error ? error.message : "Unknown error"}`);
          setAnalyzing(false);
          setAnalysisProgress("");
          return;
        }
      }

      // Verify we have a valid video file
      if (!videoFile || videoFile.size === 0) {
        throw new Error("Video file is not available. Please ensure the video is downloaded.");
      }

      const duration = videoToAnalyze.duration;

      // Check file size limit (browser limit, not just API)
      // Warn if > 2GB (Chrome max file size in memory is large, but good to warn)
      const fileSizeMB = videoFile.size / 1024 / 1024;
      if (fileSizeMB > 100) {
        console.warn(`Large video file detected: ${fileSizeMB.toFixed(2)}MB. Processing may take longer.`);
      }

      setAnalysisProgress("Analyzing video...");

      // Use FormData to stream the file instead of reading into memory as Base64
      const formData = new FormData();
      formData.append("video_id", videoToAnalyze.video_id);
      formData.append("duration", duration.toString());
      if (currentVideo.youtube_url) {
        // If we downloaded it, we have the file, but let's pass the URL as metadata if needed
        // But the backend needs the file content since we can't trust the URL to be re-downloadable easily
        // (unless we implemented persistent storage, which we simulated with indexedDB)
        formData.append("youtube_url", currentVideo.youtube_url);
      }
      formData.append("video_file", videoFile);
      formData.append("video_mime_type", videoFile.type || "video/mp4");

      // Call API to analyze complete video
      const response = await fetch("/api/gemini/analyze-video", {
        method: "POST",
        // Do NOT set Content-Type header when sending FormData, browser sets it with boundary
        body: formData,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        console.error("Analysis error details:", errorData);
        throw new Error(errorData.details || errorData.error || `Analysis failed with status ${response.status}`);
      }

      const data = await response.json();
      const points = data.points || [];
      const full_video_summary = data.full_video_summary || null;

      // Only clear existing annotations after successful analysis
      setAnalysisProgress("Clearing old annotations...");
      try {
        // Delete all existing annotations from storage
        await storage.deleteAllAnnotations(videoToAnalyze.video_id);
        // Clear annotations list
        setAnnotations([]);
        // Reset form
        resetForm();
      } catch (error) {
        console.error("Error clearing annotations:", error);
        // Continue even if clearing fails, as we'll save new annotations anyway
      }

      setAnalysisProgress(`Creating ${points.length} annotations...`);

      // Get video metadata to check for existing ASR data
      let videoMetadata: { 
        full_video_asr?: string | null;
        full_video_asr_utterances?: Array<{
          text: string;
          start_time: number;
          end_time: number;
        }> | null;
      } | null = null;
      try {
        videoMetadata = await storage.getVideoMetadata(videoToAnalyze.video_id);
      } catch (error) {
        console.warn("Failed to load video metadata for ASR:", error);
      }

      // Helper function to extract voiceover_asr for a specific time point
      const extractVoiceoverASR = (time: number): string => {
        if (!videoMetadata) {
          return "";
        }
        
        // Try to extract from utterances with timestamps (more accurate)
        const utterances = videoMetadata.full_video_asr_utterances;
        if (utterances && Array.isArray(utterances) && utterances.length > 0) {
          // Convert time from seconds to milliseconds (ASR API uses milliseconds)
          const timeMs = time * 1000;
          
          // Find utterances that overlap with the time point
          // Look for utterances within a 2-second window around the time point
          const windowStart = timeMs - 1000; // 1 second before
          const windowEnd = timeMs + 1000; // 1 second after
          
          const matchingUtterances = utterances.filter((utterance: any) => {
            const start = utterance.start_time || 0;
            const end = utterance.end_time || 0;
            // Check if utterance overlaps with the time window
            return (start <= windowEnd && end >= windowStart);
          });
          
          if (matchingUtterances.length > 0) {
            // Combine matching utterances
            return matchingUtterances.map((u: any) => u.text).join(" ");
          }
        }
        
        // Fallback: if no utterances available, return empty string
        // (We don't want to use the full transcript as it's not time-specific)
        return "";
      };

      // Create annotation records for each detected point
      const newAnnotations: any[] = [];
      for (const point of points) {
        // Get frame index
        const frameIndex = Math.floor(point.time * fps);

        // Initialize simplified AI annotation (details to be filled later)
        const aiAnnotation = {
          frame_desc_current: point.description || "",
          context: "",
          voiceover_asr: "",
          sfx_emotion: {
            value: "",
            otherText: null,
          },
        };

        // Create human annotation based on detected type
        const humanAnnotation: any = {
          user_next_action: [point.suggested_action],
          brolls: [],
          overlays: [],
          transition: null,
          pan_zoom_type: null,
          other_action_content: null,
        };

        // Initialize fields if action matches, but leave specific values null for AI Fill to handle
        if (point.suggested_action === "ADD_TRANSITION") {
          humanAnnotation.transition = {
            type: "Other",
            otherText: null,
          };
        }

        const annotation: any = {
          video_id: videoToAnalyze.video_id,
          video_name: videoToAnalyze.name,
          fps,
          t_sec: point.time,
          frame_index: frameIndex,
          ai: aiAnnotation,
          human: humanAnnotation,
          created_at: new Date().toISOString(),
        };

        newAnnotations.push(annotation);
      }

      // Analyze details for each point (AI Fill) - parallel batch processing
      setAnalysisProgress(`Analyzing details for ${newAnnotations.length} points (AI Fill)...`);
      
      const processAnnotation = async (annotation: any, index: number) => {
        try {
          const currentTime = annotation.t_sec;
          const prevCompareTime = Math.max(0, currentTime - 1);
          
          let frameImageBase64: string | undefined;
          let prevCompareFrameImageBase64: string | undefined;
          
          if (videoRef.current && videoToAnalyze.file) {
            try {
              const videoSrc = videoToAnalyze.url;
              if (videoSrc && !videoToAnalyze.youtube_url) {
                const video = videoRef.current;
                
                frameImageBase64 = await thumbnailExtractor.extractFrame(
                  videoSrc,
                  currentTime,
                  video.videoWidth || 1280,
                  video.videoHeight || 720,
                  'high'
                );

                prevCompareFrameImageBase64 = await thumbnailExtractor.extractFrame(
                  videoSrc,
                  prevCompareTime,
                  video.videoWidth || 1280,
                  video.videoHeight || 720,
                  'high'
                );
              }
            } catch (error) {
              console.warn(`Failed to extract frames at ${currentTime}s:`, error);
            }
          }
          
          const analyzeResponse = await fetch("/api/gemini/analyze", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              video_id: videoToAnalyze.video_id,
              t_sec: currentTime,
              frame_image_base64: frameImageBase64,
              compare_frame_image_base64: prevCompareFrameImageBase64,
              compare_time: prevCompareTime,
              full_video_summary: full_video_summary,
              suggested_action: annotation.human.user_next_action[0],
              description: annotation.ai.frame_desc_current,
              confidence: points[index]?.confidence,
            }),
          });
          
          if (analyzeResponse.ok) {
            const analyzeData = await analyzeResponse.json();
            
            annotation.ai = {
              ...annotation.ai,
              frame_desc_current: analyzeData.frame_desc_current || annotation.ai.frame_desc_current,
              context: "",
              voiceover_asr: analyzeData.voiceover_asr || "",
              sfx_emotion: analyzeData.sfx_emotion || { value: "", otherText: null },
            };

            const action = annotation.human.user_next_action[0];
            if (action === "ADD_BROLL" && analyzeData.broll_keywords) {
              annotation.human.brolls = [{
                keywords: analyzeData.broll_keywords,
                position_type: analyzeData.broll_position_type || "Cutaway",
                position: null,
                layout_orientation: null,
              }];
            }
            if (action === "ADD_TRANSITION" && analyzeData.transition_type) {
              annotation.human.transition = {
                type: analyzeData.transition_type,
                otherText: analyzeData.transition_type === "Other" ? null : null,
              };
            }
            if (action === "OVERLAY" && analyzeData.overlay_content) {
              annotation.human.overlays = [{
                type: "Text",
                position: "Center",
                content: analyzeData.overlay_content,
              }];
            }
            if (action === "PAN_ZOOM" && analyzeData.pan_zoom_type) {
              annotation.human.pan_zoom_type = analyzeData.pan_zoom_type;
            }
          }
        } catch (error) {
          console.warn(`Error processing point details at ${annotation.t_sec}s:`, error);
        }
      };

      // Process in batches with concurrency limit
      const concurrency = AI_CONFIG.gemini.concurrency;
      let completed = 0;
      
      for (let i = 0; i < newAnnotations.length; i += concurrency) {
        const batch = newAnnotations.slice(i, i + concurrency);
        const batchPromises = batch.map((annotation, batchIndex) => 
          processAnnotation(annotation, i + batchIndex)
        );
        
        await Promise.all(batchPromises);
        completed += batch.length;
        setAnalysisProgress(`Analyzing details: ${completed}/${newAnnotations.length} points...`);
      }

      setAnalysisProgress("Saving annotations...");
      for (const annotation of newAnnotations) {
        await storage.saveAnnotation(annotation);
      }

      // Save video-level metadata (full_video_summary)
      setAnalysisProgress("Saving video metadata...");
      await storage.updateVideoMetadata(videoToAnalyze.video_id, {
        full_video_summary,
      });

      // Reload annotations
      const allAnnotations = await storage.getAnnotations(videoToAnalyze.video_id);
      setAnnotations(allAnnotations);

      setAnalysisProgress("");
      const analysisMessage = `Analysis complete! Found ${newAnnotations.length} points (${points.filter((p: any) => p.suggested_action === 'ADD_TRANSITION').length} transitions, ${points.filter((p: any) => p.suggested_action === 'ADD_BROLL').length} B-roll, ${points.filter((p: any) => p.suggested_action === 'OVERLAY').length} overlays, ${points.filter((p: any) => p.suggested_action === 'PAN_ZOOM').length} pan/zoom)`;
      
      // Optionally trigger ASR extraction
      const shouldExtractASR = confirm(
        `${analysisMessage}`
      );
      
    } catch (error) {
      console.error("Video analysis error:", error);
      alert(`Analysis failed: ${error instanceof Error ? error.message : "Unknown error"}`);
    } finally {
      setAnalyzing(false);
      setAnalysisProgress("");
    }
  };


  // Extract ASR from video
  const handleExtractASR = useCallback(async (silent = false) => {
    if (!currentVideo) {
      if (!silent) alert("Please select a video first");
      return;
    }

    // Check if we have either a YouTube URL or a local file
    const hasYouTubeUrl = currentVideo.youtube_url && currentVideo.youtube_url.trim();
    const hasLocalFile = currentVideo.file && currentVideo.file.size > 0;

    if (!hasYouTubeUrl && !hasLocalFile) {
      if (!silent) alert("Cannot extract ASR: No video source available.");
      return;
    }

    setIsExtractingASR(true);
    setAsrStatus("extracting");
    setAsrError(null);

    try {
      let submitBody: Record<string, string>;

      // Prefer YouTube URL for ASR (direct public URL)
      if (hasYouTubeUrl) {
        setAsrProgress("Extracting audio from YouTube...");
        submitBody = {
          action: "submit",
          youtube_url: currentVideo.youtube_url!,
        };
      } else {
        // Fall back to video base64 for local files
        setAsrProgress("Preparing video for ASR...");
        const videoBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = reader.result as string;
            const base64 = result.includes(",") ? result.split(",")[1] : result;
            resolve(base64);
          };
          reader.onerror = reject;
          reader.readAsDataURL(currentVideo!.file);
        });
        submitBody = {
          action: "submit",
          video_base64: videoBase64,
        };
      }

      // Submit ASR task
      setAsrProgress("Submitting ASR task...");
      const submitResponse = await fetch("/api/doubao/asr", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(submitBody),
      });

      if (!submitResponse.ok) {
        const errorData = await submitResponse.json();
        throw new Error(errorData.error || errorData.details || "Failed to submit ASR task");
      }

      const submitData = await submitResponse.json();
      const taskId = submitData.task_id;
      const xTtLogid = submitData.x_tt_logid || "";

      if (!taskId) {
        throw new Error("No task ID returned from ASR API");
      }

      // Check if this is a mock response
      const isMock = submitData.is_mock || taskId.startsWith("local_") || taskId.startsWith("mock_");
      if (isMock) {
        console.log("[ASR] Using mock mode - Doubao API requires public URL");
      }

      // Poll for results with exponential backoff
      setAsrProgress("Processing ASR (this may take a while)...");
      let pollCount = 0;
      const maxPolls = isMock ? 1 : 60; // For mock, only poll once; otherwise 60 polls
      const initialDelay = isMock ? 500 : 2000; // For mock, poll quickly

      while (pollCount < maxPolls) {
        await new Promise((resolve) => {
          // Exponential backoff: 2s, 4s, 8s, 16s, then cap at 10s (for real API)
          const delay = isMock ? initialDelay : Math.min(initialDelay * Math.pow(2, Math.min(pollCount, 3)), 10000);
          setTimeout(resolve, delay);
        });

        setAsrProgress(`Querying ASR results... (attempt ${pollCount + 1}/${maxPolls})`);

        const queryResponse = await fetch("/api/doubao/asr", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            action: "query",
            task_id: taskId,
            x_tt_logid: xTtLogid,
          }),
        });

        if (!queryResponse.ok) {
          const errorData = await queryResponse.json();
          throw new Error(errorData.error || errorData.details || "Failed to query ASR results");
        }

        const queryData = await queryResponse.json();

        if (queryData.status === "success" && queryData.result) {
          // ASR completed successfully
          const transcript = queryData.result.text || "";
          const utterances = queryData.result.utterances || [];
          const isResultMock = queryData.is_mock || isMock;
          
          // Save ASR result to video metadata
          // Store both the full text and the structured data with utterances
          await storage.updateVideoMetadata(currentVideo.video_id, {
            full_video_asr: transcript,
            full_video_asr_utterances: utterances, // Store utterances for time-based extraction
          });

          // Update current video metadata
          const updatedVideo = { ...currentVideo };
          // Note: We need to update the assets list as well
          setAssets(prevAssets => prevAssets.map(v => 
            v.video_id === currentVideo.video_id 
              ? { ...v, full_video_asr: transcript } 
              : v
          ));

          setAsrProgress("");
          setAsrStatus("success");
          
          if (!silent) {
            if (isResultMock) {
              alert(
                `ASR extraction completed (Mock Mode)\n\n` +
                `Note: This is mock data because Doubao API requires a publicly accessible audio URL.\n\n` +
                `To get real ASR results:\n` +
                `1. Upload your video/audio to cloud storage (Aliyun OSS, TOS, etc.)\n` +
                `2. Use the public URL with the API\n\n` +
                `Transcript length: ${transcript.length} characters`
              );
            } else {
              alert(`ASR extraction completed successfully!\n\nTranscript length: ${transcript.length} characters`);
            }
          } else {
            console.log(`[ASR] Completed successfully. Transcript length: ${transcript.length}`);
          }
          return;
        } else if (queryData.status === "processing") {
          // Still processing, continue polling
          pollCount++;
        } else if (queryData.status === "failed") {
          // ASR task failed with error
          const errorCode = queryData.error_code || "unknown";
          const errorMessage = queryData.error_message || "Unknown error";
          throw new Error(`ASR processing failed (${errorCode}): ${errorMessage}`);
        } else {
          throw new Error(`Unexpected ASR status: ${queryData.status}`);
        }
      }

      // If we've exhausted all polls
      throw new Error("ASR processing timed out. Please try again later.");
    } catch (error) {
      console.error("ASR extraction error:", error);
      const errorMessage = error instanceof Error ? error.message : "Unknown error";
      setAsrStatus("failed");
      setAsrError(errorMessage);
      if (!silent) {
        alert(
          `Failed to extract ASR: ${errorMessage}\n\n` +
          `Make sure Doubao API credentials are configured in .env.local`
        );
      }
      setAsrProgress("");
    } finally {
      setIsExtractingASR(false);
    }
  }, [currentVideo, setAssets, setIsExtractingASR, setAsrProgress, setAsrStatus, setAsrError]);

  // Load annotations and check ASR status when video changes
  useEffect(() => {
    if (!currentVideo) {
      setAsrStatus("idle");
      setAsrError(null);
      return;
    }

    const loadData = async () => {
      try {
        // Load annotations
        const annotations = await storage.getAnnotations(currentVideo.video_id);
        setAnnotations(annotations);

        // Check existing ASR status
        const metadata = await storage.getVideoMetadata(currentVideo.video_id);
        if (metadata.full_video_asr) {
          // ASR already exists - no need to extract again
          console.log("[ASR] Found existing ASR data, skipping extraction");
          setAsrStatus("success");
          setAsrError(null);
        } else {
          // ASR is missing - auto-extract
          console.log("[ASR] No existing ASR found, auto-starting extraction...");
          setAsrStatus("missing");
          handleExtractASR(true); // Silent mode
        }
      } catch (error) {
        console.error("Load data error:", error);
      }
    };

    loadData();
  }, [currentVideo, setAnnotations, handleExtractASR, setAsrStatus, setAsrError]);

  // Delete video asset
  const handleDeleteVideo = async (video: VideoMetadata, e: React.MouseEvent) => {
    e.stopPropagation();
    
    // Single confirmation dialog
    const isCurrentVideo = currentVideo?.video_id === video.video_id;
    const message = isCurrentVideo
      ? `Are you sure you want to delete "${video.name}"? This video is currently in use. Deleting it will stop playback and delete all annotations for this video.`
      : `Are you sure you want to delete "${video.name}"? This will also delete all annotations for this video.`;
    
    if (!confirm(message)) {
      return;
    }

    try {
      // Revoke blob URL before deleting
      if (video.url && video.url.startsWith('blob:')) {
        URL.revokeObjectURL(video.url);
      }
      
      await storage.deleteVideo(video.video_id);
      setAssets(assets.filter(a => a.video_id !== video.video_id));
      
      // If deleted video was current, clear it and all related state
      if (currentVideo?.video_id === video.video_id) {
        setCurrentVideo(null);
        setIsPlaying(false);
        setCurrentTime(0);
        // Clear annotations, form, and timeline markers
        setAnnotations([]);
        resetForm();
      }
    } catch (error) {
      console.error("Delete video error:", error);
      alert("Failed to delete video");
    }
  };

  // Handle retry ASR extraction event from AnnotationList
  useEffect(() => {
    const handleRetryASR = () => {
      handleExtractASR(false);
    };
    window.addEventListener("retryAsrExtraction", handleRetryASR);
    return () => window.removeEventListener("retryAsrExtraction", handleRetryASR);
  }, [handleExtractASR]);

  // 快捷键处理
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 忽略在输入框中的快捷键
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }

      const video = document.querySelector("video") as HTMLVideoElement;
      if (!video || !currentVideo) return;

      switch (e.key) {
        case " ":
          e.preventDefault();
          if (video.paused) {
            video.play();
            setIsPlaying(true);
          } else {
            video.pause();
            setIsPlaying(false);
          }
          break;

        case "ArrowLeft":
          e.preventDefault();
          if (e.shiftKey) {
            // Shift+Left: 后退 1 秒
            const newTime = Math.max(0, video.currentTime - 1);
            video.currentTime = newTime;
            setCurrentTime(newTime);
          } else {
            // Left: 逐帧后退
            const frameTime = 1 / fps;
            const newTime = Math.max(0, video.currentTime - frameTime);
            video.currentTime = newTime;
            setCurrentTime(newTime);
          }
          break;

        case "ArrowRight":
          e.preventDefault();
          if (e.shiftKey) {
            // Shift+Right: 前进 1 秒
            const newTime = Math.min(
              video.duration,
              video.currentTime + 1
            );
            video.currentTime = newTime;
            setCurrentTime(newTime);
          } else {
            // Right: 逐帧前进
            const frameTime = 1 / fps;
            const newTime = Math.min(
              video.duration,
              video.currentTime + frameTime
            );
            video.currentTime = newTime;
            setCurrentTime(newTime);
          }
          break;

        case "s":
        case "S":
          e.preventDefault();
          // 触发保存
          const saveBtn = document.getElementById(
            "save-annotation-btn"
          ) as HTMLButtonElement;
          if (saveBtn) {
            saveBtn.click();
          }
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [currentVideo, fps, setCurrentTime, setIsPlaying]);

  // Close menus when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.youtube-menu')) {
        setShowYouTubeMenu(false);
      }
      if (!target.closest('.video-menu')) {
        setShowVideoMenu(false);
      }
    };
    if (showYouTubeMenu || showVideoMenu) {
      window.addEventListener("click", handleClickOutside);
      return () => window.removeEventListener("click", handleClickOutside);
    }
  }, [showYouTubeMenu, showVideoMenu]);

  if (!initialized) {
    return (
      <div className="flex items-center justify-center h-screen bg-[var(--background)]">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 border-2 border-[var(--accent-primary)] border-t-transparent rounded-full animate-spin" />
          <p className="text-[var(--text-secondary)] text-sm">Loading Pandora...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[var(--background)]">
      {/* Top toolbar - Editorial refined header */}
      <header className="bg-[var(--background-panel)] border-b border-[var(--border-subtle)] px-5 py-3 flex items-center justify-between relative z-20">
        {/* Logo Section */}
        <div
          className="flex items-center gap-3 cursor-pointer group"
          onClick={() => alert(`Pandora Video Annotation Platform\n\nApp Version: ${APP_VERSION}\nModel: ${AI_CONFIG.gemini.videoAnalysis}\nData Version: ${DATA_VERSION}`)}
        >
          {/* Refined logo mark */}
          <div className="relative">
            <div className="w-9 h-9 bg-gradient-to-br from-[var(--accent-primary)] to-amber-600 rounded-lg flex items-center justify-center shadow-lg shadow-amber-900/20 transition-transform group-hover:scale-105">
              <span className="font-display text-lg font-semibold text-[var(--background)]">P</span>
            </div>
            <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-[var(--color-success)] rounded-full border-2 border-[var(--background-panel)]" />
          </div>
          <div className="flex flex-col">
            <h1 className="font-display text-lg font-semibold tracking-tight text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] transition-colors">
              Pandora
            </h1>
            <span className="text-2xs text-[var(--text-muted)] uppercase tracking-wider">Video Annotation</span>
          </div>
        </div>

        {/* Actions Section */}
        <div className="flex items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,video/quicktime,video/webm"
            onChange={handleFileUpload}
            className="hidden"
          />

          {/* Upload Button - Primary action */}
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-[var(--background)] rounded-md text-sm font-medium transition-all hover:shadow-glow flex items-center gap-2"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
            </svg>
            Upload
          </button>

          {/* YouTube Menu */}
          <div className="relative youtube-menu">
            <button
              onClick={(e) => {
                e.stopPropagation();
                setShowYouTubeMenu(!showYouTubeMenu);
              }}
              disabled={analyzing || downloading}
              className="px-4 py-2 bg-[var(--surface-2)] hover:bg-[var(--surface-3)] text-[var(--text-primary)] border border-[var(--border-default)] rounded-md disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium transition-all flex items-center gap-2"
            >
              <svg className="w-4 h-4 text-red-500" fill="currentColor" viewBox="0 0 24 24">
                <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
              </svg>
              YouTube
              <svg className={`w-3 h-3 transition-transform ${showYouTubeMenu ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {showYouTubeMenu && (
              <div className="absolute top-full right-0 mt-2 bg-[var(--background-card)] border border-[var(--border-default)] rounded-lg shadow-lg z-50 min-w-[320px] animate-fade-in" onClick={(e) => e.stopPropagation()}>
                <div className="p-4 space-y-3">
                  <div className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                    </svg>
                    {downloading ? "Downloading video..." : "Paste YouTube URL"}
                  </div>
                  <input
                    type="text"
                    value={downloadYoutubeUrl}
                    onChange={(e) => setDownloadYoutubeUrl(e.target.value)}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="w-full px-3 py-2.5 bg-[var(--surface-1)] text-[var(--text-primary)] border border-[var(--border-default)] rounded-md text-sm placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-primary-muted)] transition-all"
                    disabled={downloading}
                    autoFocus
                  />
                  {downloading && (
                    <div className="flex items-center gap-2 text-sm text-[var(--color-warning)]">
                      <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                      Downloading video...
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Divider */}
          {assets.length > 0 && <div className="w-px h-6 bg-[var(--border-subtle)]" />}

          {/* Video Selection */}
          {assets.length > 0 && (
            <div className="flex items-center gap-2">
              <select
                value={currentVideo?.video_id || ""}
                onChange={(e) => {
                  const video = assets.find(v => v.video_id === e.target.value);
                  if (video) {
                    handleSelectVideo(video);
                  }
                }}
                className="px-3 py-2 bg-[var(--surface-1)] text-[var(--text-primary)] border border-[var(--border-default)] rounded-md text-sm min-w-[200px] focus:border-[var(--accent-primary)] focus:ring-2 focus:ring-[var(--accent-primary-muted)] transition-all cursor-pointer"
              >
                <option value="">Select video...</option>
                {assets.map((video) => (
                  <option key={video.video_id} value={video.video_id}>
                    {video.name} ({Math.floor(video.duration)}s)
                  </option>
                ))}
              </select>

              {/* Video Menu */}
              {currentVideo && (
                <div className="relative video-menu">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowVideoMenu(!showVideoMenu);
                    }}
                    className="p-2 bg-[var(--surface-1)] hover:bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-default)] rounded-md transition-all"
                    title="Video options"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z" />
                    </svg>
                  </button>
                  {showVideoMenu && (
                    <div className="absolute top-full right-0 mt-2 bg-[var(--background-card)] border border-[var(--border-default)] rounded-lg shadow-lg z-50 min-w-[200px] animate-fade-in" onClick={(e) => e.stopPropagation()}>
                      <div className="p-2 space-y-1">
                        <button
                          onClick={() => {
                            handleDownloadVideo(currentVideo);
                            setShowVideoMenu(false);
                          }}
                          className="w-full text-left px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--surface-2)] rounded-md flex items-center gap-2 transition-colors"
                        >
                          <svg className="w-4 h-4 text-[var(--text-secondary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                          </svg>
                          Download Video
                        </button>
                        <button
                          onClick={() => {
                            handleDeleteVideo(currentVideo, { stopPropagation: () => {} } as React.MouseEvent);
                            setShowVideoMenu(false);
                          }}
                          className="w-full text-left px-3 py-2 text-sm text-[var(--color-error)] hover:bg-[var(--color-error-muted)] rounded-md flex items-center gap-2 transition-colors"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                          Delete Video
                        </button>
                        <div className="border-t border-[var(--border-subtle)] my-2" />
                        <div className="px-3 py-2">
                          <label className="text-xs text-[var(--text-tertiary)] uppercase tracking-wider block mb-2">Frame Rate</label>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              value={fps}
                              onChange={(e) => {
                                const newFps = parseInt(e.target.value) || 30;
                                setFps(newFps);
                                if (currentVideo) {
                                  const updated = { ...currentVideo, fps: newFps };
                                  setCurrentVideo(updated);
                                  storage.saveVideo(updated);
                                }
                              }}
                              min="1"
                              max="120"
                              className="w-full px-3 py-1.5 bg-[var(--surface-1)] text-[var(--text-primary)] border border-[var(--border-default)] rounded text-sm"
                            />
                            <span className="text-xs text-[var(--text-muted)]">fps</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Main content area */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Top section: Side panels + Video player */}
        <div ref={containerRef} className="flex-1 flex overflow-hidden min-h-0">
          {/* Left Annotation List Panel */}
          {leftPanelVisible ? (
            <>
              <aside
                className="bg-[var(--background-panel)] border-r border-[var(--border-subtle)] flex flex-col flex-shrink-0"
                style={{
                  width: `${leftPanelWidth}px`,
                  minWidth: "250px",
                  maxWidth: "400px",
                }}
              >
                <div className="panel-header">
                  <h2>Library</h2>
                  <button
                    onClick={() => setLeftPanelVisible(false)}
                    className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded transition-colors"
                    title="Hide panel"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
                    </svg>
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto">
                  <AnnotationList
                    onAnalyze={handleAnalyzeVideo}
                    isAnalyzing={analyzing}
                    analysisProgress={analysisProgress}
                  />
                </div>
              </aside>
              <Resizer
                onResize={(deltaX) => {
                  const newWidth = leftPanelWidth + deltaX;
                  setLeftPanelWidth(Math.max(250, Math.min(400, newWidth)));
                }}
                direction="horizontal"
              />
            </>
          ) : (
            <button
              onClick={() => setLeftPanelVisible(true)}
              className="self-center m-2 p-2 bg-[var(--surface-1)] hover:bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg border border-[var(--border-subtle)] shadow-md transition-all flex-shrink-0"
              title="Show Library"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M13 5l7 7-7 7M5 5l7 7-7 7" />
              </svg>
            </button>
          )}

          {/* Center Video Player */}
          <main className="flex-1 flex flex-col bg-[var(--background)] min-w-0">
            <div className="flex-1 relative">
              <VideoPlayer videoRef={videoRef} />
            </div>
          </main>

          {/* Right Annotation Form Panel */}
          {rightPanelVisible ? (
            <>
              <Resizer
                onResize={(deltaX) => {
                  const newWidth = rightPanelWidth - deltaX;
                  setRightPanelWidth(Math.max(300, Math.min(600, newWidth)));
                }}
                direction="horizontal"
              />
              <aside
                className="border-l border-[var(--border-subtle)] bg-[var(--background-panel)] flex flex-col flex-shrink-0"
                style={{
                  width: `${rightPanelWidth}px`,
                  minWidth: "300px",
                  maxWidth: "600px",
                }}
              >
                <div className="panel-header">
                  <h2>Inspector</h2>
                  <button
                    onClick={() => setRightPanelVisible(false)}
                    className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded transition-colors"
                    title="Hide panel"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13 5l7 7-7 7m-8-14l7 7-7 7" />
                    </svg>
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto">
                  <AnnotationForm />
                </div>
              </aside>
            </>
          ) : (
            <button
              onClick={() => setRightPanelVisible(true)}
              className="self-center m-2 p-2 bg-[var(--surface-1)] hover:bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg border border-[var(--border-subtle)] shadow-md transition-all flex-shrink-0"
              title="Show Inspector"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
              </svg>
            </button>
          )}
        </div>

        {/* Bottom section: Timeline */}
        <Resizer
          onResize={(deltaY) => {
            const newHeight = bottomPanelHeight - deltaY;
            setBottomPanelHeight(Math.max(250, Math.min(300, newHeight)));
          }}
          direction="vertical"
        />
        <div className="w-full bg-[var(--background-panel)] flex-none z-10 border-t border-[var(--border-subtle)]" style={{ height: bottomPanelHeight }}>
          <TimelineBar videoRef={videoRef} height={bottomPanelHeight} />
        </div>
      </div>
    </div>
  );
}
