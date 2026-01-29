/**
 * Thumbnail extraction manager with queue and cache
 * Uses a dedicated video element to avoid affecting playback
 * Implements tiered thumbnail loading strategy with parallel processing
 */

import { resizeThumbnail } from "./thumbnailUtils";

interface ExtractTask {
  videoSrc: string;
  time: number;
  width: number;
  height: number;
  priority: 'high' | 'low' | 'medium'; // Priority levels for progressive loading
  resolve: (dataUrl: string) => void;
  reject: (error: Error) => void;
  cancelToken?: AbortController;
}

interface CachedThumbnail {
  dataUrl: string;
  width: number;
  height: number;
}

class ThumbnailExtractor {
  private queue: ExtractTask[] = [];
  private processing = false;
  private maxConcurrency = 4; // Process up to 4 thumbnails in parallel
  private activeTasks = 0;
  // Cache: videoSrc_time -> CachedThumbnail (size-independent caching)
  private cache = new Map<string, CachedThumbnail>();
  // Cancel tokens for request cancellation
  private cancelTokens = new Map<string, AbortController>();
  // Multiple video elements for concurrent processing (one per concurrent task per video source)
  // Use a pool of video elements to avoid seek conflicts
  private extractVideoPools: Map<string, HTMLVideoElement[]> = new Map(); // videoSrc -> array of video elements
  private videoElementIndex: Map<string, number> = new Map(); // videoSrc -> next available index
  private videoElementLocks: Map<HTMLVideoElement, boolean> = new Map(); // video element -> is locked
  private backgroundGenerationActive = false; // Track if background generation is running

  /**
   * Get or create a dedicated video element for thumbnail extraction
   * Creates a pool of video elements (one per concurrent task) to avoid seek conflicts
   * This video element is separate from the playback video, so it won't affect playhead
   * Uses locking mechanism to ensure each video element is only used by one task at a time
   */
  private async getExtractVideo(videoSrc: string): Promise<HTMLVideoElement> {
    // Get or create video element pool for this source
    let videoPool = this.extractVideoPools.get(videoSrc);
    if (!videoPool) {
      videoPool = [];
      this.extractVideoPools.set(videoSrc, videoPool);
      this.videoElementIndex.set(videoSrc, 0);
    }
    
    // Find an available (unlocked) video element
    let availableVideo: HTMLVideoElement | null = null;
    for (const video of videoPool) {
      if (!this.videoElementLocks.get(video)) {
        availableVideo = video;
        break;
      }
    }
    
    // If no available video and we can create more, create a new one
    if (!availableVideo && videoPool.length < this.maxConcurrency) {
      // Create new video element
      const video = document.createElement("video");
      video.src = videoSrc;
      video.crossOrigin = "anonymous";
      video.preload = "metadata";
      video.muted = true;
      video.playsInline = true;
      video.style.display = "none"; // Hide the video element
      document.body.appendChild(video);
      
      // Wait for video to be ready before using it
      await new Promise<void>((resolve, reject) => {
        const handleLoadedMetadata = () => {
          video.removeEventListener("loadedmetadata", handleLoadedMetadata);
          video.removeEventListener("error", handleError);
          resolve();
        };
        
        const handleError = () => {
          video.removeEventListener("loadedmetadata", handleLoadedMetadata);
          video.removeEventListener("error", handleError);
          reject(new Error("Video failed to load"));
        };
        
        if (video.readyState >= 1) {
          resolve();
        } else {
          video.addEventListener("loadedmetadata", handleLoadedMetadata);
          video.addEventListener("error", handleError);
          
          // Timeout after 5 seconds
          setTimeout(() => {
            video.removeEventListener("loadedmetadata", handleLoadedMetadata);
            video.removeEventListener("error", handleError);
            if (video.readyState >= 1) {
              resolve();
            } else {
              reject(new Error("Video load timeout"));
            }
          }, 5000);
        }
      });
      
      videoPool.push(video);
      availableVideo = video;
    }
    
    // If still no available video, wait a bit and retry (with timeout)
    if (!availableVideo) {
      // Wait for a video to become available (max 2 seconds)
      const startTime = Date.now();
      const maxWait = 2000;
      while (!availableVideo && (Date.now() - startTime) < maxWait) {
        await new Promise(resolve => setTimeout(resolve, 50));
        for (const video of videoPool) {
          if (!this.videoElementLocks.get(video)) {
            availableVideo = video;
            break;
          }
        }
      }
    }
    
    // If still no available video, use the first one (fallback - should be rare)
    if (!availableVideo && videoPool.length > 0) {
      availableVideo = videoPool[0];
    }
    
    if (!availableVideo) {
      throw new Error("Failed to get video element for extraction");
    }
    
    // Lock the video element
    this.videoElementLocks.set(availableVideo, true);
  
    
    return availableVideo;
  }
  
  /**
   * Release a video element lock
   */
  private releaseExtractVideo(video: HTMLVideoElement): void {
    this.videoElementLocks.set(video, false);

  }

  /**
   * Extract a frame from video at a specific time
   * @param videoSrc - Source URL of the video
   * @param time - Time in seconds
   * @param width - Thumbnail width
   * @param height - Thumbnail height
   * @param priority - Priority level (high for visible, medium for preload, low for background)
   */
  async extractFrame(
    videoSrc: string,
    time: number,
    width: number,
    height: number,
    priority: 'high' | 'medium' | 'low' = 'high'
  ): Promise<string> {
    // Create cache keys
    const timeKey = `${videoSrc}_${time.toFixed(3)}`;
    const exactKey = `${timeKey}_${width}_${height}`;
    
    // Check exact cache match first
    const exactCached = this.cache.get(exactKey);
    if (exactCached && exactCached.width === width && exactCached.height === height) {
      return exactCached.dataUrl;
    }
    
    // Check time-based cache (size-independent)
    const timeCached = this.cache.get(timeKey);
    if (timeCached && timeCached.width >= width && timeCached.height >= height) {
      // Resize from larger cached thumbnail
      try {
        const resized = await resizeThumbnail(timeCached.dataUrl, width, height);
        // Cache the resized version
        this.cache.set(exactKey, { dataUrl: resized, width, height });
        return resized;
      } catch (error) {
        console.warn("Failed to resize cached thumbnail, extracting new one:", error);
        // Fall through to extract new thumbnail
      }
    }
    
    // Cancel any existing request for this exact thumbnail
    const existingCancelToken = this.cancelTokens.get(exactKey);
    if (existingCancelToken) {
      existingCancelToken.abort();
    }
    
    // Create new cancel token
    const cancelToken = new AbortController();
    this.cancelTokens.set(exactKey, cancelToken);
    
    return new Promise<string>((resolve, reject) => {
      const task: ExtractTask = {
        videoSrc,
        time,
        width,
        height,
        priority,
        cancelToken,
        resolve: (dataUrl) => {
          // Cache by both time (for size-independent reuse) and exact key
          this.cache.set(timeKey, { dataUrl, width, height });
          this.cache.set(exactKey, { dataUrl, width, height });
          this.cancelTokens.delete(exactKey);
          resolve(dataUrl);
        },
        reject: (error) => {
          this.cancelTokens.delete(exactKey);
          reject(error);
        },
      };

      // Insert task based on priority
      // Priority order: high > medium > low
      if (priority === 'high') {
        // Insert before first medium or low priority task
        const firstLowerIndex = this.queue.findIndex(t => t.priority !== 'high');
        if (firstLowerIndex >= 0) {
          this.queue.splice(firstLowerIndex, 0, task);
        } else {
          this.queue.push(task);
        }
      } else if (priority === 'medium') {
        // Insert before first low priority task
        const firstLowIndex = this.queue.findIndex(t => t.priority === 'low');
        if (firstLowIndex >= 0) {
          this.queue.splice(firstLowIndex, 0, task);
        } else {
          this.queue.push(task);
        }
      } else {
        this.queue.push(task);
      }

      this.processQueue();
    });
  }

  /**
   * Process the extraction queue with parallel processing
   * High priority tasks are processed first, with concurrency limit
   */
  private async processQueue() {
    if (this.processing) {
      return;
    }

    this.processing = true;

    // Process tasks in parallel (up to maxConcurrency)
    while (this.queue.length > 0 || this.activeTasks > 0) {
      // Start new tasks up to concurrency limit
      while (this.activeTasks < this.maxConcurrency && this.queue.length > 0) {
        const task = this.queue.shift()!;
        this.activeTasks++;
        
        // Process task asynchronously
        this.processTask(task).finally(() => {
          this.activeTasks--;
        });
      }
      
      // Yield to event loop
      await new Promise(resolve => setTimeout(resolve, 10));
    }

    this.processing = false;
  }

  /**
   * Process a single extraction task
   */
  private async processTask(task: ExtractTask) {
    // Check if task was cancelled
    if (task.cancelToken?.signal.aborted) {
      task.reject(new Error("Task cancelled"));
      return;
    }

    try {
      const dataUrl = await this.extractFrameInternal(
        task.videoSrc,
        task.time,
        task.width,
        task.height,
        task.cancelToken
      );
      
      // Check again if cancelled after extraction
      if (task.cancelToken?.signal.aborted) {
        task.reject(new Error("Task cancelled"));
        return;
      }
      
      task.resolve(dataUrl);
    } catch (error) {
      if (task.cancelToken?.signal.aborted) {
        task.reject(new Error("Task cancelled"));
      } else {
        task.reject(error instanceof Error ? error : new Error("Unknown error"));
      }
    }
  }

  /**
   * Internal frame extraction logic
   * Uses dedicated video element, so it won't affect playback
   * Each concurrent task uses a locked video element to prevent seek conflicts
   */
  private async extractFrameInternal(
    videoSrc: string,
    time: number,
    width: number,
    height: number,
    cancelToken?: AbortController
  ): Promise<string> {
    const video = await this.getExtractVideo(videoSrc);
  
    
    try {
      // Log initial state
      console.log(`[ThumbnailExtractor] Starting extraction: time=${time.toFixed(3)}s, video.currentTime=${video.currentTime.toFixed(3)}s, readyState=${video.readyState}, duration=${video.duration?.toFixed(3)}s`);

    // Check cancellation
    if (cancelToken?.signal.aborted) {
      throw new Error("Task cancelled");
    }

    // Ensure video is ready - need at least metadata (readyState >= 1) for seeking
    // readyState 1 = HAVE_METADATA (enough info to know duration, dimensions)
    if (video.readyState < 1) {
      // Wait for video to have metadata
      await new Promise<void>((resolve, reject) => {
        if (video.readyState >= 1) {
          resolve();
          return;
        }
        
        const handleLoadedMetadata = () => {
          video.removeEventListener("loadedmetadata", handleLoadedMetadata);
          video.removeEventListener("error", handleError);
          resolve();
        };
        
        const handleError = () => {
          video.removeEventListener("loadedmetadata", handleLoadedMetadata);
          video.removeEventListener("error", handleError);
          reject(new Error("Video failed to load"));
        };
        
        video.addEventListener("loadedmetadata", handleLoadedMetadata);
        video.addEventListener("error", handleError);
        
        // Timeout after 5 seconds
        setTimeout(() => {
          video.removeEventListener("loadedmetadata", handleLoadedMetadata);
          video.removeEventListener("error", handleError);
          if (video.readyState >= 1) {
            resolve();
          } else {
            reject(new Error("Video metadata load timeout"));
          }
        }, 5000);
      });
    }

    // Check video dimensions
    if (video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error("Video has zero dimensions");
    }
    
    // Check if video has duration
    if (!video.duration || isNaN(video.duration)) {
      throw new Error("Video duration is not available");
    }

    // Seek to target time (this won't affect the playback video)
    const targetTime = Math.max(0, Math.min(time, video.duration || time));
    
    console.log(`[ThumbnailExtractor] Seeking to ${targetTime.toFixed(3)}s (requested: ${time.toFixed(3)}s, video duration: ${video.duration?.toFixed(3)}s)`);
    
    // Check if we're already at the target time (within tolerance)
    // Increased tolerance to handle video seek precision issues
    // Some videos have keyframe intervals that prevent exact seeking
    const timeTolerance = 0.5; // Increased from 0.1 to 0.5 seconds for better compatibility
    const currentTimeBeforeSeek = video.currentTime;
    if (Math.abs(currentTimeBeforeSeek - targetTime) < timeTolerance) {
      // Already at target time, just wait a bit for frame to be ready
      console.log(`[ThumbnailExtractor] Already at target time (${currentTimeBeforeSeek.toFixed(3)}s), waiting for frame...`);
      await new Promise(resolve => setTimeout(resolve, 50));
    } else {
      // Need to seek
      console.log(`[ThumbnailExtractor] Seeking from ${currentTimeBeforeSeek.toFixed(3)}s to ${targetTime.toFixed(3)}s`);
      video.currentTime = targetTime;
      
      // Wait for seek to complete with improved error handling
      await new Promise<void>((resolve, reject) => {
        // Check cancellation before starting seek
        if (cancelToken?.signal.aborted) {
          reject(new Error("Task cancelled"));
          return;
        }

        let resolved = false;
        let seekCompleted = false;
        
        const cleanup = () => {
          if (resolved) return;
          resolved = true;
          video.removeEventListener("seeked", handleSeeked);
          video.removeEventListener("error", handleError);
          video.removeEventListener("loadeddata", handleLoadedData);
          if (cancelToken) {
            cancelToken.signal.removeEventListener("abort", handleAbort);
          }
          clearTimeout(timeoutId);
        };

        let retryCount = 0;
        const maxRetries = 1; // Only retry once
        
        const handleSeeked = () => {
          if (resolved) return;
          seekCompleted = true;
          
          if (cancelToken?.signal.aborted) {
            cleanup();
            reject(new Error("Task cancelled"));
            return;
          }
          
          // Verify we're at the right time
          const actualTime = video.currentTime;
          const verifyTolerance = 0.5; // Accept if within 0.5 seconds
          
          if (Math.abs(actualTime - targetTime) <= verifyTolerance) {
            // Successfully seeked to target
            console.log(`[ThumbnailExtractor] Successfully seeked to ${actualTime.toFixed(3)}s (target: ${targetTime.toFixed(3)}s)`);
            cleanup();
            resolve();
            return;
          }
          
          // Seek didn't reach target, try once more if we haven't retried yet
          if (retryCount < maxRetries && video.readyState >= 1 && !isNaN(video.duration) && video.duration > 0) {
            retryCount++;
            // Re-seek to target (don't cleanup yet - we need listeners for the retry)
            video.currentTime = targetTime;
            seekCompleted = false; // Reset flag to allow another seeked event
            // Don't cleanup - let the next seeked event handle it
            return;
          }
          
          // No more retries or video not ready - accept the result or reject
          if (actualTime > 0 && video.readyState >= 1) {
            // Got a valid time, even if not exact - might be keyframe limitation
            const diff = Math.abs(actualTime - targetTime);
            console.warn(`Seek precision: expected ${targetTime.toFixed(3)}s, got ${actualTime.toFixed(3)}s (diff: ${diff.toFixed(3)}s) - may be keyframe limitation`);
            cleanup();
            resolve(); // Accept and continue - some videos have large keyframe intervals
          } else {
            cleanup();
            reject(new Error(`Video seek failed: video is not ready (readyState: ${video.readyState}, currentTime: ${actualTime})`));
          }
        };
        
        const handleError = (e: Event) => {
          cleanup();
          const errorMsg = video.error ? `Video error: ${video.error.message}` : "Seek error";
          reject(new Error(errorMsg));
        };
        
        // Also listen for loadeddata as a fallback
        const handleLoadedData = () => {
          if (!seekCompleted && !resolved) {
            const actualTime = video.currentTime;
            const verifyTolerance = 0.5; // Use larger tolerance for loadeddata check
            if (Math.abs(actualTime - targetTime) <= verifyTolerance) {
              seekCompleted = true;
              cleanup();
              resolve();
            }
          }
        };
        
        // Handle cancellation
        const handleAbort = () => {
          cleanup();
          reject(new Error("Task cancelled"));
        };
        
        if (cancelToken) {
          cancelToken.signal.addEventListener("abort", handleAbort);
        }
        
        video.addEventListener("seeked", handleSeeked, { once: true });
        video.addEventListener("error", handleError, { once: true });
        video.addEventListener("loadeddata", handleLoadedData, { once: true });
        
        // Timeout fallback with better error message
        const timeoutId = setTimeout(() => {
          if (resolved) return;
          cleanup();
          if (cancelToken?.signal.aborted) {
            reject(new Error("Task cancelled"));
          } else {
            const actualTime = video.currentTime;
            const verifyTolerance = 0.5; // Use larger tolerance for timeout check
            if (Math.abs(actualTime - targetTime) < verifyTolerance) {
              // Close enough, accept it
              resolve();
            } else if (actualTime > 0 && video.readyState >= 1) {
              const diff = Math.abs(actualTime - targetTime);
              // If difference is too large (more than 2 seconds), reject the request
              // This indicates a serious seek failure, not just keyframe limitation
              if (diff > 2.0) {
                reject(new Error(`Seek timeout: expected ${targetTime.toFixed(3)}s, got ${actualTime.toFixed(3)}s (diff: ${diff.toFixed(3)}s) - seek failed`));
              } else {
                // Got a valid time, even if not exact - might be keyframe limitation
                console.warn(`Seek timeout precision: expected ${targetTime.toFixed(3)}s, got ${actualTime.toFixed(3)}s (diff: ${diff.toFixed(3)}s) - may be keyframe limitation`);
                resolve(); // Accept and continue - some videos have large keyframe intervals
              }
            } else {
              // Video was reset or not ready
              reject(new Error(`Seek timeout: expected ${targetTime.toFixed(3)}s, got ${actualTime.toFixed(3)}s (video readyState: ${video.readyState})`));
            }
          }
        }, 5000); // Increased timeout to 5 seconds
      });
    }

    // Wait for video to be ready to render the frame
    // Ensure video has enough data loaded (readyState >= 2 = HAVE_CURRENT_DATA)
    if (video.readyState < 2) {
      await new Promise<void>((resolve, reject) => {
        const handleCanPlay = () => {
          video.removeEventListener("canplay", handleCanPlay);
          video.removeEventListener("error", handleError);
          resolve();
        };
        
        const handleError = () => {
          video.removeEventListener("canplay", handleCanPlay);
          video.removeEventListener("error", handleError);
          reject(new Error("Video failed to load for frame extraction"));
        };
        
        video.addEventListener("canplay", handleCanPlay);
        video.addEventListener("error", handleError);
        
        // Timeout after 2 seconds
        setTimeout(() => {
          video.removeEventListener("canplay", handleCanPlay);
          video.removeEventListener("error", handleError);
          if (video.readyState >= 2) {
            resolve();
          } else {
            // Still resolve if we have metadata - frame might still be extractable
            resolve();
          }
        }, 2000);
      });
    }
    
    // Additional delay to ensure frame is rendered
    // Longer delay for better frame accuracy - wait for video to actually render the frame
    await new Promise(resolve => setTimeout(resolve, 300));
    
    // Verify we're still at the target time (another task might have changed it)
    // Use larger tolerance to avoid unnecessary re-seeks
    const currentTime = video.currentTime;
    const verifyTolerance = 0.5; // Increased from 0.2 to 0.5 seconds
    if (Math.abs(currentTime - targetTime) > verifyTolerance) {
      // Time has changed significantly, re-seek
      video.currentTime = targetTime;
      // Wait for seek to complete
      await new Promise<void>((resolve) => {
        const handleSeeked = () => {
          video.removeEventListener("seeked", handleSeeked);
          resolve();
        };
        video.addEventListener("seeked", handleSeeked, { once: true });
        setTimeout(() => {
          video.removeEventListener("seeked", handleSeeked);
          resolve();
        }, 500);
      });
      // Wait for frame to render after re-seek
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    
    // Final wait to ensure video frame is fully rendered before drawing
    // This is critical for getting the correct frame
    await new Promise(resolve => setTimeout(resolve, 200));
    
    // CRITICAL: Verify we're at the correct time RIGHT BEFORE drawing
    // This ensures we're drawing the frame from the correct time point
    const finalCheckTime = video.currentTime;
    const finalTimeDiff = Math.abs(finalCheckTime - targetTime);
    console.log(`[ThumbnailExtractor] Before drawing: currentTime=${finalCheckTime.toFixed(3)}s, target=${targetTime.toFixed(3)}s, diff=${finalTimeDiff.toFixed(3)}s`);
    
    if (finalTimeDiff > 0.1) {
      // Time has changed - this should not happen if locking works correctly
      // But if it does, re-seek one more time
      console.warn(`[ThumbnailExtractor] ⚠️ Video time changed before drawing: expected ${targetTime.toFixed(3)}s, got ${finalCheckTime.toFixed(3)}s, re-seeking...`);
      video.currentTime = targetTime;
      // Wait for seek to complete
      await new Promise<void>((resolve) => {
        const handleSeeked = () => {
          video.removeEventListener("seeked", handleSeeked);
          resolve();
        };
        video.addEventListener("seeked", handleSeeked, { once: true });
        setTimeout(() => {
          video.removeEventListener("seeked", handleSeeked);
          resolve();
        }, 500);
      });
      // Wait for frame to render
      await new Promise(resolve => setTimeout(resolve, 400));
      
      // Verify one more time
      const verifyTime = video.currentTime;
      const verifyDiff = Math.abs(verifyTime - targetTime);
      console.log(`[ThumbnailExtractor] After re-seek: currentTime=${verifyTime.toFixed(3)}s, target=${targetTime.toFixed(3)}s, diff=${verifyDiff.toFixed(3)}s`);
      if (verifyDiff > 0.5) {
        throw new Error(`Failed to seek to target time: expected ${targetTime.toFixed(3)}s, got ${verifyTime.toFixed(3)}s after re-seek`);
      }
    }
    
    // Verify video dimensions are valid before drawing
    if (video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error("Video has zero dimensions - cannot extract frame");
    }

    // Validate requested dimensions
    if (width <= 0 || height <= 0) {
      throw new Error(`Invalid thumbnail dimensions: width=${width}, height=${height}`);
    }

    console.log(`[ThumbnailExtractor] Frame extraction dimensions: video=${video.videoWidth}x${video.videoHeight}, canvas=${width}x${height}, targetTime=${targetTime.toFixed(3)}s`);

    // Create canvas and draw frame
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    // Use willReadFrequently hint for better performance when reading image data multiple times
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    
    if (!ctx) {
      throw new Error("Cannot get canvas context");
    }
    
    // Calculate aspect ratio to maintain video proportions
    const videoAspect = video.videoWidth / video.videoHeight;
    const canvasAspect = width / height;
    
    let drawWidth = width;
    let drawHeight = height;
    let drawX = 0;
    let drawY = 0;
    
    // Fit video to canvas while maintaining aspect ratio (letterbox/pillarbox if needed)
    // This ensures we show the COMPLETE video frame, not a cropped portion
    if (videoAspect > canvasAspect) {
      // Video is wider than canvas - fit to width, add letterbox (black bars top/bottom)
      drawWidth = width;
      drawHeight = width / videoAspect;
      drawX = 0;
      drawY = (height - drawHeight) / 2;
    } else {
      // Video is taller than canvas - fit to height, add pillarbox (black bars left/right)
      drawHeight = height;
      drawWidth = height * videoAspect;
      drawX = (width - drawWidth) / 2;
      drawY = 0;
    }
    
    // Validate draw dimensions
    if (drawWidth <= 0 || drawHeight <= 0) {
      throw new Error(`Invalid draw dimensions: drawWidth=${drawWidth}, drawHeight=${drawHeight}, videoAspect=${videoAspect}, canvasAspect=${canvasAspect}`);
    }
    
    console.log(`[ThumbnailExtractor] Draw dimensions: ${drawWidth.toFixed(1)}x${drawHeight.toFixed(1)} at (${drawX.toFixed(1)}, ${drawY.toFixed(1)})`);
    
    // Fill background with black (for letterbox/pillarbox areas)
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, width, height);
    
    // CRITICAL: Verify time RIGHT BEFORE drawing to ensure we get the correct frame
    const preDrawTime = video.currentTime;
    const preDrawTimeDiff = Math.abs(preDrawTime - targetTime);
    if (preDrawTimeDiff > 0.1) {
      console.warn(`[ThumbnailExtractor] Video time incorrect before drawing: expected ${targetTime.toFixed(3)}s, got ${preDrawTime.toFixed(3)}s, re-seeking...`);
      video.currentTime = targetTime;
      await new Promise<void>((resolve) => {
        const handleSeeked = () => {
          video.removeEventListener("seeked", handleSeeked);
          resolve();
        };
        video.addEventListener("seeked", handleSeeked, { once: true });
        setTimeout(() => {
          video.removeEventListener("seeked", handleSeeked);
          resolve();
        }, 500);
      });
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    
    // IMPORTANT: Draw the frame immediately after verifying time
    // Don't wait between verification and drawing to avoid time changes
    const drawTime = video.currentTime;
    console.log(`[ThumbnailExtractor] Drawing frame at video.currentTime=${drawTime.toFixed(3)}s (target: ${targetTime.toFixed(3)}s), video readyState=${video.readyState}`);
    
    // Draw the video frame
    try {
      ctx.drawImage(video, drawX, drawY, drawWidth, drawHeight);
      console.log(`[ThumbnailExtractor] Successfully drew video frame to canvas`);
    } catch (error) {
      console.error(`[ThumbnailExtractor] Error drawing video frame:`, error);
      throw new Error(`Failed to draw video frame: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
    
    // Draw video frame with retry logic for black frames
    // Note: Some videos may have actual black frames at certain times, so we accept them after retries
    let drawAttempts = 0;
    const maxDrawAttempts = 3;
    let hasValidContent = false;
    let lastNonBlackCount = 0;
    
    // Check if first draw has valid content
    // If not, we'll retry in the loop below
    while (drawAttempts < maxDrawAttempts && !hasValidContent) {
      // Only redraw if this is a retry (not the first attempt)
      if (drawAttempts > 0) {
        try {
          // Verify time before each retry
          const checkTime = video.currentTime;
          const timeDiff = Math.abs(checkTime - targetTime);
          if (timeDiff > 0.1) {
            // Time changed - re-seek and re-draw
            console.warn(`Video time changed during retry (attempt ${drawAttempts + 1}): expected ${targetTime.toFixed(3)}s, got ${checkTime.toFixed(3)}s`);
            video.currentTime = targetTime;
            await new Promise<void>((resolve) => {
              const handleSeeked = () => {
                video.removeEventListener("seeked", handleSeeked);
                resolve();
              };
              video.addEventListener("seeked", handleSeeked, { once: true });
              setTimeout(() => {
                video.removeEventListener("seeked", handleSeeked);
                resolve();
              }, 500);
            });
            await new Promise(resolve => setTimeout(resolve, 400));
          }
          
          // Clear and redraw
          ctx.fillStyle = "#1a1a1a";
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(video, drawX, drawY, drawWidth, drawHeight);
        } catch (error) {
          throw new Error(`Failed to draw video frame: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
      }
      
      // Verify the canvas has content (not just black)
      // Sample multiple areas of the image to check for content
      // Ensure sampleSize is at least 1 to avoid getImageData errors
      const sampleSize = Math.max(1, Math.min(20, Math.floor(width / 4), Math.floor(height / 4)));
      const samples = [
        { x: 0, y: 0 },
        { x: Math.max(0, width - sampleSize), y: 0 },
        { x: 0, y: Math.max(0, height - sampleSize) },
        { x: Math.max(0, width - sampleSize), y: Math.max(0, height - sampleSize) },
        { x: Math.floor(width / 2), y: Math.floor(height / 2) },
      ];
      
      let totalNonBlackPixels = 0;
      for (const sample of samples) {
        // Ensure sample coordinates and size are valid
        const sampleX = Math.max(0, Math.min(sample.x, width - 1));
        const sampleY = Math.max(0, Math.min(sample.y, height - 1));
        const actualSampleWidth = Math.min(sampleSize, width - sampleX);
        const actualSampleHeight = Math.min(sampleSize, height - sampleY);
        
        if (actualSampleWidth <= 0 || actualSampleHeight <= 0) {
          continue; // Skip invalid samples
        }
        
        const imageData = ctx.getImageData(
          sampleX, 
          sampleY, 
          actualSampleWidth, 
          actualSampleHeight
        );
        const nonBlackCount = imageData.data.filter((pixel, index) => {
          // Check if pixel is not black (skip alpha channel)
          return index % 4 !== 3 && pixel > 20; // Increased threshold from 10 to 20
        }).length;
        totalNonBlackPixels += nonBlackCount;
      }
      
      // Consider valid if at least 5% of sampled pixels are non-black
      // Calculate total sampled pixels based on actual sample sizes
      let totalSampledPixels = 0;
      for (const sample of samples) {
        const sampleX = Math.max(0, Math.min(sample.x, width - 1));
        const sampleY = Math.max(0, Math.min(sample.y, height - 1));
        const actualSampleWidth = Math.min(sampleSize, width - sampleX);
        const actualSampleHeight = Math.min(sampleSize, height - sampleY);
        if (actualSampleWidth > 0 && actualSampleHeight > 0) {
          totalSampledPixels += actualSampleWidth * actualSampleHeight;
        }
      }
      const minNonBlackPixels = totalSampledPixels * 0.05;
      hasValidContent = totalNonBlackPixels > minNonBlackPixels;
      lastNonBlackCount = totalNonBlackPixels;
    
      
      // If we've tried multiple times and still get black, it might be actual video content
      // Accept it on the last attempt if we're consistently getting the same result
      // Check this BEFORE the retry logic to ensure we accept black frames on final attempt
      if (drawAttempts === maxDrawAttempts - 1 && !hasValidContent) {
        // Last attempt - if video is at approximately correct time, accept the frame even if black
        // This handles cases where the video actually has black frames
        const timeDiff = Math.abs(video.currentTime - targetTime);
        // More lenient: accept if time is close (within 1 second) and video has at least metadata
        // Also accept if time matches exactly (even if readyState is low)
        if ((timeDiff < 1.0 && video.readyState >= 1) || timeDiff < 0.01) {
          hasValidContent = true; // Accept black frame as valid if video is at approximately correct time
          console.log(`Accepting black frame at ${targetTime.toFixed(3)}s as valid video content (time diff: ${timeDiff.toFixed(3)}s, readyState: ${video.readyState})`);
        }
      }
      
      if (!hasValidContent && drawAttempts < maxDrawAttempts - 1) {
        // Canvas appears to be all black, might be a seek issue or video content
        console.warn(`Thumbnail at ${time.toFixed(3)}s appears black (attempt ${drawAttempts + 1}/${maxDrawAttempts}), video currentTime: ${video.currentTime.toFixed(3)}s, target: ${targetTime.toFixed(3)}s`);
        
        // Try different strategies based on attempt number
        if (drawAttempts === 0) {
          // First retry: Re-seek and wait longer
          video.currentTime = targetTime;
          await new Promise(resolve => setTimeout(resolve, 300));
          
          // Wait for seek to complete
          await new Promise<void>((resolve) => {
            const handleSeeked = () => {
              video.removeEventListener("seeked", handleSeeked);
              resolve();
            };
            video.addEventListener("seeked", handleSeeked, { once: true });
            setTimeout(() => {
              video.removeEventListener("seeked", handleSeeked);
              resolve();
            }, 500);
          });
          
          // Additional wait for frame to render
          await new Promise(resolve => setTimeout(resolve, 200));
        } else if (drawAttempts === 1) {
          // Second retry: Try slightly offset time (might be keyframe issue)
          const offsetTime = targetTime + 0.1; // Try 0.1s forward
          if (offsetTime <= video.duration) {
            video.currentTime = offsetTime;
            await new Promise(resolve => setTimeout(resolve, 400));
            
            await new Promise<void>((resolve) => {
              const handleSeeked = () => {
                video.removeEventListener("seeked", handleSeeked);
                resolve();
              };
              video.addEventListener("seeked", handleSeeked, { once: true });
              setTimeout(() => {
                video.removeEventListener("seeked", handleSeeked);
                resolve();
              }, 600);
            });
            
            await new Promise(resolve => setTimeout(resolve, 300));
          }
        }
      }
      
      drawAttempts++;
    }
    
    if (!hasValidContent) {
      console.error(`Failed to extract valid frame at ${time.toFixed(3)}s after ${maxDrawAttempts} attempts`);
      // Still return the canvas, but it might be black - this might be actual video content (black frame)
      // The UI can handle black thumbnails gracefully
    }
    
    // Convert to data URL
    const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
    
    // Verify data URL is valid
    if (!dataUrl || dataUrl === "data:," || dataUrl.length < 100) {
      console.error(`[ThumbnailExtractor] Invalid data URL: length=${dataUrl?.length || 0}, canvas size=${canvas.width}x${canvas.height}, drawWidth=${drawWidth.toFixed(1)}, drawHeight=${drawHeight.toFixed(1)}`);
      throw new Error("Generated thumbnail data URL is invalid or too small");
    }
    
    console.log(`[ThumbnailExtractor] Successfully generated thumbnail: canvas=${canvas.width}x${canvas.height}, draw=${drawWidth.toFixed(1)}x${drawHeight.toFixed(1)}, dataUrl length=${dataUrl.length}`);
    
    return dataUrl;
    } finally {
      // Always release the video element lock
      this.releaseExtractVideo(video);
    }
  }

  /**
   * Generate thumbnails in the background for a specific zoom level
   * This is called after visible thumbnails are loaded
   * Adaptive: only generates thumbnails that are likely to be needed
   */
  async generateBackgroundThumbnails(
    videoSrc: string,
    duration: number,
    thumbnailInterval: number,
    width: number,
    height: number,
    visibleStartTime?: number,
    visibleEndTime?: number
  ) {
    if (this.backgroundGenerationActive) {
      return; // Already generating
    }

    this.backgroundGenerationActive = true;

    try {
      // Generate thumbnails for the entire video at this interval
      const positions: number[] = [];
      for (let t = 0; t < duration; t += thumbnailInterval) {
        positions.push(Math.min(t, duration));
      }
      if (positions.length === 0 || positions[positions.length - 1] < duration - 0.1) {
        positions.push(duration);
      }

      // Prioritize visible area if provided
      const timeKey = (time: number) => `${videoSrc}_${time.toFixed(3)}`;
      const needsGeneration = (time: number) => {
        const key = timeKey(time);
        return !this.cache.has(key);
      };

      // Split into visible and non-visible
      const visiblePositions: number[] = [];
      const nonVisiblePositions: number[] = [];

      if (visibleStartTime !== undefined && visibleEndTime !== undefined) {
        positions.forEach(time => {
          if (time >= visibleStartTime && time <= visibleEndTime) {
            if (needsGeneration(time)) {
              visiblePositions.push(time);
            }
          } else {
            if (needsGeneration(time)) {
              nonVisiblePositions.push(time);
            }
          }
        });
      } else {
        positions.forEach(time => {
          if (needsGeneration(time)) {
            nonVisiblePositions.push(time);
          }
        });
      }

      // Generate visible area first (medium priority), then rest (low priority)
      const generateBatch = async (batch: number[], priority: 'medium' | 'low', batchSize = 5) => {
        for (let i = 0; i < batch.length; i += batchSize) {
          const chunk = batch.slice(i, i + batchSize);
          // Fire and forget - don't await to allow parallel processing
          chunk.forEach(time => {
            this.extractFrame(videoSrc, time, width, height, priority).catch(() => {
              // Ignore errors in background generation
            });
          });
          // Small delay between batches to not block UI
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      };

      // Generate visible area first
      if (visiblePositions.length > 0) {
        await generateBatch(visiblePositions, 'medium', 3);
      }

      // Then generate rest in background
      if (nonVisiblePositions.length > 0) {
        await generateBatch(nonVisiblePositions, 'low', 2);
      }
    } finally {
      this.backgroundGenerationActive = false;
    }
  }

  /**
   * Clear cache
   */
  clearCache() {
    this.cache.clear();
  }

  /**
   * Clear cache for a specific video
   */
  clearCacheForVideo(videoSrc: string) {
    const keysToDelete: string[] = [];
    for (const key of this.cache.keys()) {
      if (key.startsWith(videoSrc)) {
        keysToDelete.push(key);
      }
    }
    keysToDelete.forEach(key => this.cache.delete(key));
    
    // Also cancel any pending requests for this video
    const cancelTokensToAbort: AbortController[] = [];
    for (const [key, token] of this.cancelTokens.entries()) {
      if (key.startsWith(videoSrc)) {
        cancelTokensToAbort.push(token);
        this.cancelTokens.delete(key);
      }
    }
    cancelTokensToAbort.forEach(token => token.abort());
    
    // Clean up video element pool
    const videoPool = this.extractVideoPools.get(videoSrc);
    if (videoPool) {
      videoPool.forEach(video => {
        if (video && video.parentNode) {
          video.src = "";
          video.load();
          video.parentNode.removeChild(video);
        }
        // Remove lock entry
        this.videoElementLocks.delete(video);
      });
      this.extractVideoPools.delete(videoSrc);
      this.videoElementIndex.delete(videoSrc);
    }
  }

  /**
   * Cleanup - remove all extract video elements
   */
  cleanup() {
    for (const [videoSrc, videoPool] of this.extractVideoPools.entries()) {
      videoPool.forEach(video => {
        if (video && video.parentNode) {
          video.src = "";
          video.load();
          video.parentNode.removeChild(video);
        }
        // Remove lock entry
        this.videoElementLocks.delete(video);
      });
    }
    this.extractVideoPools.clear();
    this.videoElementIndex.clear();
    this.videoElementLocks.clear();
  }
}

// Export singleton instance
export const thumbnailExtractor = new ThumbnailExtractor();
