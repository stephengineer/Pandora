"use client";

import { useRef, useEffect, useState, useCallback, useMemo } from "react";
import { useAnnotationStore } from "@/store/annotationStore";
import TimelineTrack from "@/components/TimelineTrack";

interface TimelineBarProps {
  videoRef?: React.RefObject<HTMLVideoElement>;
  height?: number;
}

function PlayheadIndicator({
  currentTime,
  timelineZoom,
  timelineHeight
}: {
  currentTime: number;
  timelineZoom: number;
  timelineHeight?: number;
}) {
  const playheadPosition = currentTime * timelineZoom;
  const timeScaleHeight = 32;

  return (
    <div
      className="absolute pointer-events-none"
      style={{
        left: `${playheadPosition}px`,
        top: `${timeScaleHeight}px`,
        bottom: '0px',
        height: timelineHeight ? `${timelineHeight}px` : '100%',
        width: '2px',
        zIndex: 50,
        transform: 'translateX(-50%)',
      }}
    >
      {/* Playhead marker - elegant triangle */}
      <div className="absolute -top-3 left-1/2 transform -translate-x-1/2 z-10">
        <div className="w-0 h-0 border-l-[6px] border-r-[6px] border-t-[10px] border-transparent border-t-[var(--accent-primary)] drop-shadow-lg" />
      </div>
      {/* Playhead line */}
      <div
        className="absolute top-0 bottom-0 left-1/2 transform -translate-x-1/2 bg-[var(--accent-primary)] h-full shadow-[0_0_8px_rgba(245,158,11,0.5)]"
        style={{ width: '2px' }}
      />
    </div>
  );
}

const sliderToZoom = (sliderValue: number, minZoom: number, maxZoom: number) => {
  if (minZoom >= maxZoom) return minZoom;
  const ratio = maxZoom / minZoom;
  return minZoom * Math.pow(ratio, sliderValue / 100);
};

const zoomToSlider = (zoom: number, minZoom: number, maxZoom: number) => {
  // If no video loaded (minZoom is default/invalid) or zoom is minimal, force slider to 0
  if (!minZoom || minZoom === 1 || minZoom >= maxZoom || minZoom === Infinity || isNaN(minZoom)) return 0;
  if (zoom <= minZoom * 1.001) return 0; // Add small epsilon for float comparison
  if (zoom >= maxZoom) return 100;
  const ratio = maxZoom / minZoom;
  return 100 * Math.log(zoom / minZoom) / Math.log(ratio);
};

const getActionColor = (action: string) => {
  switch (action) {
    case "ADD_BROLL":
      return { bg: "bg-[var(--color-broll)]", border: "border-t-[var(--color-broll)]", color: "#3b82f6" };
    case "ADD_TRANSITION":
      return { bg: "bg-[var(--color-transition)]", border: "border-t-[var(--color-transition)]", color: "#a855f7" };
    case "OVERLAY":
      return { bg: "bg-[var(--color-text-overlay)]", border: "border-t-[var(--color-text-overlay)]", color: "#f97316" };
    case "PAN_ZOOM":
      return { bg: "bg-[var(--color-pan-zoom)]", border: "border-t-[var(--color-pan-zoom)]", color: "#06b6d4" };
    case "OTHER":
      return { bg: "bg-[var(--color-other)]", border: "border-t-[var(--color-other)]", color: "#22c55e" };
    default:
      return { bg: "bg-[var(--accent-primary)]", border: "border-t-[var(--accent-primary)]", color: "#f59e0b" };
  }
};

export default function TimelineBar({ videoRef: externalVideoRef, height = 200 }: TimelineBarProps) {
  const timelineRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const {
    currentVideo,
    currentTime,
    setCurrentTime,
    annotations,
    timelineZoom,
    setTimelineZoom,
    timelineScrollLeft,
    setTimelineScrollLeft,
    loadAnnotation,
  } = useAnnotationStore();
  const [isDragging, setIsDragging] = useState(false);
  const initializedZoomRef = useRef<string | null>(null);
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);

  const duration = currentVideo?.duration || 0;
  
  const containerWidth = scrollContainerRef.current?.clientWidth || 1000;
  const minZoom = useMemo(() => {
    // If no video or 0 duration, return a value that ensures slider stays at 0
    if (duration === 0) return 1; 
    // Account for 2rem (32px) horizontal margin/padding
    const availableWidth = Math.max(0, containerWidth - 32);
    return Math.max(0.5, availableWidth / duration);
  }, [duration, containerWidth]);
  
  const maxZoom = 200; 
  
  const timelineWidth = duration * timelineZoom;

  const headerHeight = 48;
  const rulerHeight = 32;
  const trackTopMargin = 8;
  const rulerBottomMargin = 50; // Increased margin for more spacing
  // FIXED track height (Thumbnails + Clip Header)
  const FIXED_TRACK_HEIGHT = 100;
  
  // No longer needed: const containerHeight = height - headerHeight;
  // No longer needed: const trackHeight = Math.max(50, containerHeight - rulerHeight - trackTopMargin - 20);

  useEffect(() => {
    if (!currentVideo) {
      initializedZoomRef.current = null;
      return;
    }
  }, [currentVideo]);

  useEffect(() => {
    if (!currentVideo || duration === 0) return;
    
    const initKey = `${currentVideo.video_id}-${duration}`;
    if (initializedZoomRef.current === initKey) return;
    
    const container = scrollContainerRef.current;
    if (!container) {
      const timer = setTimeout(() => {
        if (initializedZoomRef.current === initKey) return;
        setTimelineZoom(minZoom);
        setTimelineScrollLeft(0);
        initializedZoomRef.current = initKey;
      }, 100);
      return () => clearTimeout(timer);
    }
    
    setTimelineZoom(minZoom);
    setTimelineScrollLeft(0);
    initializedZoomRef.current = initKey;
  }, [currentVideo, duration, setTimelineZoom, setTimelineScrollLeft, minZoom]);

  const pxToTime = useCallback((px: number) => {
    return px / timelineZoom;
  }, [timelineZoom]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const frames = Math.floor((seconds % 1) * (currentVideo?.fps || 30));
    return `${mins}:${secs.toString().padStart(2, "0")}.${frames
      .toString()
      .padStart(2, "0")}`;
  };

  const handleTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!timelineRef.current || duration === 0) return;

    const rect = timelineRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    // x is already relative to the timeline start (accounting for scroll because rect.left moves), 
    // so we don't need to add timelineScrollLeft
    const newTime = x / timelineZoom;
    setCurrentTime(Math.max(0, Math.min(newTime, duration)));
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    setIsDragging(true);
    handleTimelineClick(e);
  };

  const handleMarkerClick = (annotation: any, e: React.MouseEvent) => {
    e.stopPropagation();
    setCurrentTime(annotation.t_sec);
    loadAnnotation(annotation);
  };

  const handleZoomChange = useCallback((newZoom: number) => {
    if (duration === 0) return;
    
    const clampedZoom = Math.max(minZoom, Math.min(maxZoom, newZoom));
    
    const playheadPx = currentTime * clampedZoom;
    const currentContainerWidth = scrollContainerRef.current?.clientWidth || 0;
    const newScroll = playheadPx - currentContainerWidth / 2;
    
    setTimelineZoom(clampedZoom);
    setTimelineScrollLeft(Math.max(0, newScroll));
  }, [duration, minZoom, maxZoom, currentTime, setTimelineZoom, setTimelineScrollLeft]);

  const handleZoomIn = useCallback(() => {
    const currentSlider = zoomToSlider(timelineZoom, minZoom, maxZoom);
    const newSlider = Math.min(100, currentSlider + 10);
    const newZoom = sliderToZoom(newSlider, minZoom, maxZoom);
    handleZoomChange(newZoom);
  }, [timelineZoom, minZoom, maxZoom, handleZoomChange]);
  
  const handleZoomOut = useCallback(() => {
    const currentSlider = zoomToSlider(timelineZoom, minZoom, maxZoom);
    const newSlider = Math.max(0, currentSlider - 10);
    const newZoom = sliderToZoom(newSlider, minZoom, maxZoom);
    handleZoomChange(newZoom);
  }, [timelineZoom, minZoom, maxZoom, handleZoomChange]);

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const sliderValue = Number(e.target.value);
    const newZoom = sliderToZoom(sliderValue, minZoom, maxZoom);
    handleZoomChange(newZoom);
  };

  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      const container = scrollContainerRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      const isOverTimeline = 
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;

      if ((e.ctrlKey || e.metaKey) && isOverTimeline) {
        e.preventDefault();
        e.stopPropagation();
        if (e.deltaY < 0) {
          handleZoomIn();
        } else {
          handleZoomOut();
        }
      }
    };

    const container = scrollContainerRef.current;
    if (container) {
      container.addEventListener("wheel", handleWheel, { passive: false });
      return () => {
        container.removeEventListener("wheel", handleWheel);
      };
    }
  }, [timelineZoom, currentTime, duration, minZoom, handleZoomIn, handleZoomOut]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || duration === 0) return;

    if (isDragging) {
      return;
    }

    const playheadPx = currentTime * timelineZoom;
    const containerWidth = container.clientWidth;
    const scrollLeft = container.scrollLeft;

    const threshold = containerWidth * 0.1; 
    if (playheadPx < scrollLeft - threshold || playheadPx > scrollLeft + containerWidth + threshold) {
      const newScroll = playheadPx - containerWidth / 2;
      container.scrollLeft = Math.max(0, newScroll);
      setTimelineScrollLeft(container.scrollLeft);
    }
  }, [currentTime, timelineZoom, duration, isDragging, setTimelineScrollLeft]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (container) {
      container.scrollLeft = timelineScrollLeft;
    }
  }, [timelineScrollLeft]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging || !timelineRef.current || duration === 0) return;

      const rect = timelineRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      // x is already relative to the timeline start, no need to add scrollLeft
      const newTime = x / timelineZoom;
      setCurrentTime(Math.max(0, Math.min(newTime, duration)));
    };

    const handleMouseUp = () => {
      setIsDragging(false);
    };

    if (isDragging) {
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
      return () => {
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
      };
    }
  }, [isDragging, duration, setCurrentTime, timelineZoom]);

  const handleScroll = () => {
    if (scrollContainerRef.current) {
      setTimelineScrollLeft(scrollContainerRef.current.scrollLeft);
    }
  };

  useEffect(() => {
    const updateVideoElement = () => {
      const video = externalVideoRef?.current || 
        (typeof document !== "undefined" ? document.querySelector("video") as HTMLVideoElement | null : null);
      if (video) {
        setVideoElement(video);
      } else {
        setVideoElement(null);
      }
    };
    
    updateVideoElement();
    
    const video = externalVideoRef?.current || 
      (typeof document !== "undefined" ? document.querySelector("video") as HTMLVideoElement | null : null);
    
    if (video) {
      const events = ["loadedmetadata", "canplay", "loadeddata"];
      events.forEach(e => video.addEventListener(e, updateVideoElement));
      
      const checkInterval = setInterval(() => {
        if (video.readyState >= 2) {
          updateVideoElement();
          clearInterval(checkInterval);
        }
      }, 500);
      
      return () => {
        events.forEach(e => video.removeEventListener(e, updateVideoElement));
        clearInterval(checkInterval);
      };
    }
  }, [externalVideoRef, currentVideo?.video_id]);

  return (
    <div
      className="w-full bg-[var(--background-panel)] flex flex-col"
      style={{ height: `${height}px` }}
    >
      {/* Timeline Header */}
      <div className="flex items-center justify-between px-4 py-2 bg-[var(--background-panel)] border-b border-[var(--border-subtle)] h-[48px]">
        {/* Left: Timeline label */}
        <div className="flex items-center gap-2">
          <svg className="w-4 h-4 text-[var(--text-muted)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h7" />
          </svg>
          <span className="text-xs font-medium text-[var(--text-tertiary)] uppercase tracking-wider">Timeline</span>
        </div>

        {/* Right: Zoom controls */}
        <div className="flex items-center gap-3">
          <button
            onClick={handleZoomOut}
            className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-1)] rounded-md transition-all"
            title="Zoom Out"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <circle cx="11" cy="11" r="8" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M8 11h6" />
            </svg>
          </button>

          <div className="relative w-32">
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={zoomToSlider(timelineZoom, minZoom, maxZoom)}
              onChange={handleSliderChange}
              className="w-full h-1 rounded-full cursor-pointer"
            />
          </div>

          <button
            onClick={handleZoomIn}
            className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-1)] rounded-md transition-all"
            title="Zoom In"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <circle cx="11" cy="11" r="8" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M11 8v6M8 11h6" />
            </svg>
          </button>
        </div>
      </div>
      
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="relative flex-1 overflow-x-auto overflow-y-hidden bg-[var(--background)] px-4"
      >
        <div
          className="relative"
          style={{
            width: `${Math.max(timelineWidth, (scrollContainerRef.current?.clientWidth || 0) - 32)}px`,
            minWidth: "100%",
            height: "100%"
          }}
        >
          {duration > 0 && (
            <div
              className="sticky top-0 left-0 w-full h-8 bg-[var(--background)] border-none z-10"
            >
              {(() => {
                const container = scrollContainerRef.current;
                const containerWidth = container?.clientWidth || 1000;
                
                const visibleStartTime = Math.max(0, timelineScrollLeft / timelineZoom);
                const visibleEndTime = Math.min(duration, (timelineScrollLeft + containerWidth) / timelineZoom);
                const visibleDuration = visibleEndTime - visibleStartTime;
                
                let timeInterval = 1;
                const targetLabelCount = 10;
                
                if (visibleDuration > 0) {
                  const calculatedInterval = visibleDuration / targetLabelCount;
                  const standardIntervals = [10, 5, 2, 1, 0.5, 0.2, 0.1];
                  let closestInterval = standardIntervals[standardIntervals.length - 1];
                  let minDiff = Infinity;
                  
                  for (const standard of standardIntervals) {
                    const diff = Math.abs(calculatedInterval - standard);
                    if (diff < minDiff) {
                      minDiff = diff;
                      closestInterval = standard;
                    }
                  }
                  
                  if (calculatedInterval > 10) {
                    closestInterval = Math.round(calculatedInterval / 10) * 10;
                  }
                  
                  timeInterval = closestInterval;
                }
                
                const padding = Math.max(timeInterval * 3, 10);
                const startMarkerTime = Math.max(0, Math.floor((visibleStartTime - padding) / timeInterval) * timeInterval);
                const endMarkerTime = Math.min(duration, Math.ceil((visibleEndTime + padding) / timeInterval) * timeInterval);
                
                const markers: { time: number; position: number }[] = [];
                
                for (let time = startMarkerTime; time <= endMarkerTime; time += timeInterval) {
                  if (time < 0 || time > duration) continue;
                  
                  const position = time * timelineZoom;
                  
                  if (position >= timelineScrollLeft - 100 && position <= timelineScrollLeft + containerWidth + 100) {
                    markers.push({ time, position });
                  }
                }
                
                return markers.map((marker, idx) => (
                  <div
                    key={`time-${marker.time}-${idx}`}
                    className="absolute top-0 bottom-0 flex flex-col items-center justify-end pb-1"
                    style={{
                      left: `${marker.position}px`,
                      transform: 'translateX(-50%)',
                    }}
                  >
                    <div className="w-px h-2 bg-[var(--border-strong)] mb-1" />
                    <div className="text-2xs text-[var(--text-muted)] font-mono leading-none whitespace-nowrap tabular-nums">
                      {Math.floor(marker.time / 60).toString().padStart(2, '0')}:{Math.floor(marker.time % 60).toString().padStart(2, '0')}
                    </div>
                  </div>
                ));
              })()}
            </div>
          )}
          
          <div
            ref={timelineRef}
            className="relative w-full cursor-pointer px-4"
            style={{ 
              height: `${FIXED_TRACK_HEIGHT}px`,
              marginTop: `${trackTopMargin + rulerBottomMargin}px`, // Add margin to total top margin
            }}
            onMouseDown={handleMouseDown}
          >
            {currentVideo && currentVideo.url && (
              <TimelineTrack
                videoSrc={currentVideo.url}
                duration={duration}
                zoom={timelineZoom}
                scrollLeft={timelineScrollLeft}
                containerWidth={scrollContainerRef.current?.clientWidth || 0}
                height={FIXED_TRACK_HEIGHT}
                isDragging={isDragging}
              />
            )}
            
            {annotations.map((annotation, annotationIndex) => {
              const left = annotation.t_sec * timelineZoom;
              const actions = Array.isArray(annotation.human?.user_next_action)
                ? annotation.human.user_next_action
                : annotation.human?.user_next_action
                  ? [annotation.human.user_next_action]
                  : [];
              
              const displayActions = actions.length > 0 ? actions : [""];
              
              const firstActionColor = getActionColor(displayActions[0]);
              
              return (
                <div
                  key={annotationIndex}
                  className="absolute top-0 bottom-0"
                  style={{ 
                    left: `${left}px`,
                    width: '2px',
                    zIndex: 20,
                    transform: 'translateX(-50%)',
                  }}
                >
                  {displayActions.map((action, actionIndex) => {
                    const color = getActionColor(action);
                    const topOffset = -9 - (actionIndex * 10); // Keep this offset relative to the track
                    
                    return (
                      <div 
                        key={`${annotationIndex}-${actionIndex}`}
                        className={`absolute left-1/2 transform -translate-x-1/2 w-0 h-0 border-l-[6px] border-r-[6px] border-t-[8px] border-transparent ${color.border} cursor-pointer hover:scale-125 transition-transform`}
                        style={{ top: `${topOffset}px` }}
                        onClick={(e) => handleMarkerClick(annotation, e)}
                        title={action || "Annotation"}
                      />
                    );
                  })}
                  
                  <div
                    className={`w-full h-full ${firstActionColor.bg} opacity-70`}
                  />
                </div>
              );
            })}
          </div>
          
          <PlayheadIndicator 
            currentTime={currentTime}
            timelineZoom={timelineZoom}
            timelineHeight={Math.max(height, FIXED_TRACK_HEIGHT + rulerHeight + headerHeight)}
          />
        </div>
      </div>
    </div>
  );
}