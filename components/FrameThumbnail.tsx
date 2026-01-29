/* eslint-disable @next/next/no-img-element */
"use client";

import React, { useEffect, useState, useRef, useMemo } from "react";
import { thumbnailExtractor } from "@/lib/thumbnailExtractor";

interface FrameThumbnailProps {
  videoSrc: string;
  time: number;
  width: number; // Extraction width (fixed, e.g., 300px)
  height: number; // Extraction height (fixed, e.g., 169px)
  containerWidth?: number; // Container width (varies with zoom)
  containerHeight?: number; // Container height (varies with zoom)
  priority?: 'high' | 'medium' | 'low';
  isDragging?: boolean; // Prevent loading states during dragging
}

// 检查是否是 YouTube URL
function isYouTubeUrl(url: string): boolean {
  return /(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/.test(url);
}

// 从 YouTube URL 提取视频 ID
function extractYouTubeId(url: string): string | null {
  const match = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

// 获取 YouTube 缩略图 URL
// 注意：YouTube 不提供精确到秒的缩略图，这里使用默认缩略图
function getYouTubeThumbnailUrl(videoId: string, quality: 'default' | 'medium' | 'high' | 'standard' | 'maxres' = 'medium'): string {
  // YouTube 缩略图质量选项：
  // default.jpg - 120x90
  // mqdefault.jpg - 320x180 (medium quality)
  // hqdefault.jpg - 480x360 (high quality)
  // sddefault.jpg - 640x480 (standard definition)
  // maxresdefault.jpg - 1280x720 (maximum resolution)
  const qualityMap: Record<string, string> = {
    'default': 'default',
    'medium': 'mqdefault',
    'high': 'hqdefault',
    'standard': 'sddefault',
    'maxres': 'maxresdefault',
  };
  const qualityKey = qualityMap[quality] || 'mqdefault';
  return `https://img.youtube.com/vi/${videoId}/${qualityKey}.jpg`;
}

// Memoize component to prevent unnecessary re-renders
const FrameThumbnail = ({
  videoSrc,
  time,
  width, // Extraction width (fixed)
  height, // Extraction height (fixed)
  containerWidth, // Container width (varies with zoom, defaults to width)
  containerHeight, // Container height (varies with zoom, defaults to height)
  priority = 'high',
  isDragging = false,
}: FrameThumbnailProps) => {
  // Use container dimensions for display, extraction dimensions for extraction
  const displayWidth = containerWidth ?? width;
  const displayHeight = containerHeight ?? height;
  // Use refs to persist loaded thumbnails across re-renders
  const loadedThumbnailsRef = useRef<Map<string, string>>(new Map());
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shouldLoad, setShouldLoad] = useState(priority === 'high'); // High priority loads immediately
  const elementRef = useRef<HTMLDivElement>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const retryCountRef = useRef(0);
  const maxRetries = 2;
  
  // Create stable cache key based on videoSrc and time (not width/height)
  // Round time to 0.1s precision to avoid duplicate requests for very close times
  const cacheKey = useMemo(() => `${videoSrc}_${Math.round(time * 10) / 10}`, [videoSrc, time]);
  
  // Track previous videoSrc to detect video switches
  const prevVideoSrcRef = useRef<string>(videoSrc);
  
  // Reset thumbnail state when video source changes to prevent showing old video's thumbnails
  useEffect(() => {
    if (prevVideoSrcRef.current !== videoSrc) {
      prevVideoSrcRef.current = videoSrc;
      // Clear state to force reload for new video
      setThumbnailUrl(null);
      setLoading(true);
      setError(null);
      setShouldLoad(priority === 'high');
    }
  }, [videoSrc, priority]);

  // Intersection Observer for lazy loading (only for medium/low priority)
  useEffect(() => {
    if (priority === 'high' || shouldLoad) {
      return; // High priority or already loading, skip observer
    }

    if (!elementRef.current) return;

    observerRef.current = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setShouldLoad(true);
            observerRef.current?.disconnect();
            observerRef.current = null;
          }
        });
      },
      {
        rootMargin: '50px', // Start loading 50px before entering viewport
        threshold: 0.01,
      }
    );

    observerRef.current.observe(elementRef.current);

    return () => {
      if (observerRef.current) {
        observerRef.current.disconnect();
        observerRef.current = null;
      }
    };
  }, [priority, shouldLoad]);

  // Initialize from cache if available - this runs first
  useEffect(() => {
    const cached = loadedThumbnailsRef.current.get(cacheKey);
    if (cached) {
      setThumbnailUrl(cached);
      setLoading(false);
      setError(null);
    }
  }, [cacheKey]);

  // Load thumbnail when shouldLoad becomes true
  useEffect(() => {
    if (!shouldLoad) {
      console.log(`[FrameThumbnail] Not loading yet: time=${time.toFixed(3)}s, priority=${priority}, shouldLoad=${shouldLoad}`);
      return;
    }

    // Check if we already have this thumbnail cached (persistent cache)
    const cached = loadedThumbnailsRef.current.get(cacheKey);
    if (cached) {
      // Use cached version immediately - don't reload
      console.log(`[FrameThumbnail] Using cached thumbnail: time=${time.toFixed(3)}s`);
      if (thumbnailUrl !== cached) {
        setThumbnailUrl(cached);
      }
      setLoading(false);
      setError(null);
      return;
    }

    // If we already have thumbnailUrl for this cacheKey, don't reload
    if (thumbnailUrl && !error) {
      // Already loaded, cache it and don't reload
      loadedThumbnailsRef.current.set(cacheKey, thumbnailUrl);
      setLoading(false);
      return;
    }

    if (!videoSrc) {
      console.warn(`[FrameThumbnail] No video source: time=${time.toFixed(3)}s`);
      setLoading(false);
      setError("No video source");
      return;
    }

    let cancelled = false;

    const extractFrame = async () => {
      try {
        console.log(`[FrameThumbnail] Starting extraction: time=${time.toFixed(3)}s, width=${width}, height=${height}`);
        setLoading(true);
        setError(null);
        
        // Check if this is a YouTube URL
        if (isYouTubeUrl(videoSrc)) {
          const videoId = extractYouTubeId(videoSrc);
          if (videoId) {
            // Use YouTube thumbnail API
            // Note: YouTube doesn't provide frame-accurate thumbnails, so we use the default thumbnail
            const thumbnailUrl = getYouTubeThumbnailUrl(videoId, 'medium');
            
            // Load the image to verify it exists
            const img = new Image();
            img.crossOrigin = "anonymous";
            
            await new Promise<void>((resolve, reject) => {
              img.onload = () => {
                if (!cancelled) {
                  // Convert image to data URL for consistency
                  const canvas = document.createElement('canvas');
                  canvas.width = width;
                  canvas.height = height;
                  const ctx = canvas.getContext('2d');
                  if (ctx) {
                    ctx.drawImage(img, 0, 0, width, height);
                    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
                    loadedThumbnailsRef.current.set(cacheKey, dataUrl);
                    setThumbnailUrl(dataUrl);
                    setLoading(false);
                    setError(null);
                    retryCountRef.current = 0;
                  }
                }
                resolve();
              };
              img.onerror = () => {
                if (!cancelled) {
                  setError("Failed to load YouTube thumbnail");
                  setLoading(false);
                }
                reject(new Error("Failed to load YouTube thumbnail"));
              };
              img.src = thumbnailUrl;
            });
            
            return;
          }
        }
        
        // Use the thumbnail extractor which handles queueing and caching
        // Uses dedicated video element, so it won't affect playback
        // Validate dimensions before extraction
        if (width <= 0 || height <= 0) {
          throw new Error(`Invalid dimensions for thumbnail extraction: width=${width}, height=${height}`);
        }
        
        console.log(`[FrameThumbnail] Extracting thumbnail: time=${time.toFixed(3)}s, width=${width}, height=${height}`);
        const dataUrl = await thumbnailExtractor.extractFrame(
          videoSrc,
          time,
          width,
          height,
          priority
        );
        
        if (!cancelled) {
          // Cache the thumbnail permanently in ref (survives re-renders)
          console.log(`[FrameThumbnail] Successfully extracted thumbnail: time=${time.toFixed(3)}s, dataUrl length=${dataUrl.length}, dimensions=${width}x${height}`);
          loadedThumbnailsRef.current.set(cacheKey, dataUrl);
          setThumbnailUrl(dataUrl);
          setLoading(false);
          setError(null);
          retryCountRef.current = 0; // Reset retry count on success
        }
      } catch (error) {
        if (!cancelled) {
          console.error("Error extracting frame at time", time, ":", error);
          
          // Retry logic
          if (retryCountRef.current < maxRetries) {
            retryCountRef.current++;
            setTimeout(() => {
              if (!cancelled) {
                extractFrame();
              }
            }, 1000 * retryCountRef.current); // Exponential backoff
          } else {
            setLoading(false);
            setError(error instanceof Error ? error.message : "Unknown error");
          }
        }
      }
    };

    // Small delay to ensure video ref is set (only for high priority)
    const delay = priority === 'high' ? 100 : 0;
    const timer = setTimeout(() => {
      extractFrame();
    }, delay);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [videoSrc, time, width, height, priority, shouldLoad, cacheKey, maxRetries, error, thumbnailUrl]);

  // Get display URL - prioritize state, fallback to persistent cache
  // This ensures thumbnail stays visible even if component re-renders
  const displayUrl = useMemo(() => {
    const url = thumbnailUrl || loadedThumbnailsRef.current.get(cacheKey) || null;
    if (url) {
      console.log(`[FrameThumbnail] ✅ Display URL available: time=${time.toFixed(3)}s, url length=${url.length}, fromCache=${!thumbnailUrl}`);
    } else {
      console.log(`[FrameThumbnail] ⚠️ No display URL: time=${time.toFixed(3)}s, thumbnailUrl=${!!thumbnailUrl}, cache=${loadedThumbnailsRef.current.has(cacheKey)}`);
    }
    return url;
  }, [thumbnailUrl, cacheKey, time]);
  
  const isLoaded = displayUrl !== null;
  // Once loaded, never show loading again - use persistent cache
  // During dragging, never show loading state to prevent flickering
  const shouldShowLoading = loading && !isLoaded && !isDragging;

  if (error && !isLoaded) {
    return (
      <div
        className="bg-gray-800 flex items-center justify-center"
        style={{ width: `${width}px`, height: `${height}px` }}
        title={error}
      >
        <div className="text-gray-500 text-xs">Error</div>
      </div>
    );
  }

  // Show loading only if we truly don't have a thumbnail
  // Never show loading spinner - always show placeholder to prevent flickering
  if (shouldShowLoading) {
    return (
      <div
        ref={elementRef}
        className="bg-gray-800"
        style={{ 
          width: `${width}px`, 
          height: `${height}px`,
          pointerEvents: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
      >
        {/* Always show static placeholder, never animated spinner to prevent flickering */}
        <div className="w-full h-full bg-gradient-to-br from-gray-800 to-gray-900" />
      </div>
    );
  }

  // Debug: Log rendering state (only for first few thumbnails to avoid spam)
  if (time <= 5) {
    console.log(`[FrameThumbnail] Rendering: time=${time.toFixed(3)}s, width=${width}, height=${height}, hasUrl=${!!displayUrl}, loading=${loading}, error=${!!error}`);
  }
  
  return (
    <div 
      ref={elementRef}
      style={{ 
        width: '100%', // Use 100% to fill parent container completely
        height: '100%', // Use 100% to fill parent container completely
        minWidth: '1px', // Minimum to ensure visibility
        minHeight: '1px',
        pointerEvents: 'none', // Prevent clicking on thumbnails
        userSelect: 'none', // Prevent text selection
        WebkitUserSelect: 'none',
        display: 'block',
        position: 'absolute', // Absolute positioning to fill parent
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: displayUrl ? 'transparent' : '#1a1a1a', // Show background only when no image
        overflow: 'hidden', // Ensure image doesn't overflow
        // Use background-image for seamless tiling/filling like video editing software
        backgroundImage: displayUrl ? `url(${displayUrl})` : 'none',
        backgroundSize: 'cover', // Fill entire container, may crop to maintain aspect ratio
        backgroundPosition: 'center center', // Center the image
        backgroundRepeat: 'no-repeat', // Don't repeat, just fill
        margin: 0,
        padding: 0,
      }} 
      className={displayUrl ? '' : 'bg-gray-800'}
    >
      {/* Hidden img element for loading detection */}
      {displayUrl && (
        <img
          key={cacheKey} // Stable key prevents image reload
          src={displayUrl}
          alt=""
          style={{ 
            position: 'absolute',
            width: 0,
            height: 0,
            opacity: 0,
            pointerEvents: 'none',
          }}
          onLoad={() => {
            console.log(`[FrameThumbnail] ✅ Image loaded successfully: time=${time.toFixed(3)}s, src length=${displayUrl.length}, container=${displayWidth}x${displayHeight}, extracted=${width}x${height}`);
          }}
          onError={(e) => {
            console.error(`[FrameThumbnail] ❌ Image load error for thumbnail at time ${time.toFixed(3)}s:`, e);
            // Don't set error if we have a cached version - just log it
            if (!loadedThumbnailsRef.current.has(cacheKey)) {
              setError("Image load failed");
            }
          }}
          loading="eager" // Use eager loading to prevent flickering
        />
      )}
      {/* Fallback placeholder (should rarely show if logic is correct) */}
      {!displayUrl && (
        <div 
          className="w-full h-full bg-gray-800 pointer-events-none select-none"
          style={{ minWidth: '1px', minHeight: '1px' }}
        >
          {/* Show placeholder text for debugging */}
          {loading && (
            <div className="text-gray-600 text-xs p-1">Loading...</div>
          )}
        </div>
      )}
    </div>
  );
};

export default React.memo(FrameThumbnail, (prevProps, nextProps) => {
  const shouldUpdate = (
    prevProps.time !== nextProps.time ||
    prevProps.videoSrc !== nextProps.videoSrc ||
    prevProps.width !== nextProps.width ||
    prevProps.height !== nextProps.height ||
    prevProps.containerWidth !== nextProps.containerWidth ||
    prevProps.containerHeight !== nextProps.containerHeight ||
    prevProps.isDragging !== nextProps.isDragging
  );
  return !shouldUpdate;
});
