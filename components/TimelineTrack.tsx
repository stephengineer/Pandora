"use client";

import React, { useMemo } from "react";
import FrameThumbnail from "@/components/FrameThumbnail";

interface TimelineTrackProps {
  videoSrc: string;
  duration: number;
  zoom: number;
  scrollLeft: number;
  containerWidth: number;
  height: number;
  isDragging: boolean;
}

const THUMBNAIL_WIDTH = 120;

const TimelineTrack = ({
  videoSrc,
  duration,
  zoom,
  scrollLeft,
  containerWidth,
  height,
  isDragging,
}: TimelineTrackProps) => {
  const totalWidth = duration * zoom;
  
  const startIndex = Math.max(0, Math.floor(scrollLeft / THUMBNAIL_WIDTH) - 2);
  const endIndex = Math.min(
    Math.ceil(totalWidth / THUMBNAIL_WIDTH),
    Math.ceil((scrollLeft + containerWidth) / THUMBNAIL_WIDTH) + 2
  );

  const visibleThumbnails = useMemo(() => {
    const thumbnails = [];
    for (let i = startIndex; i < endIndex; i++) {
      const left = i * THUMBNAIL_WIDTH;
      const time = left / zoom;
      
      if (time > duration) continue;

      thumbnails.push({
        index: i,
        left,
        time,
        width: Math.min(THUMBNAIL_WIDTH, totalWidth - left),
      });
    }
    return thumbnails;
  }, [startIndex, endIndex, zoom, duration, totalWidth]);

  return (
    <div
      className="absolute top-0 left-0 h-full select-none rounded-lg border-2 border-white/20 bg-gray-800 overflow-hidden box-border"
      style={{
        width: `${totalWidth}px`,
        height: `${height}px`,
        zIndex: 1,
      }}
    >
      {/* Thumbnails Container */}
      <div 
        className="relative w-full h-full overflow-hidden"
      >
        {visibleThumbnails.map((thumb) => (
          <div
            key={`thumb-${thumb.index}`}
            className="absolute top-0 overflow-hidden border-r border-gray-700/50 my-1"
            style={{
              left: `${thumb.left}px`,
              width: `${thumb.width}px`,
              height: "calc(100% - 8px)", // Add vertical margin (4px top + 4px bottom)
              top: "4px"
            }}
          >
            <FrameThumbnail
              videoSrc={videoSrc}
              time={thumb.time}
              width={THUMBNAIL_WIDTH}
              height={height - 8} // Adjust height for margin
              containerWidth={thumb.width}
              containerHeight={height - 8}
              priority={
                thumb.left >= scrollLeft && thumb.left <= scrollLeft + containerWidth
                  ? "high"
                  : "low"
              }
              isDragging={isDragging}
            />
          </div>
        ))}
        
        {/* Darken overlay for unused part if any */}
        <div className="absolute inset-0 bg-black/10 pointer-events-none" />
      </div>
    </div>
  );
};

export default React.memo(TimelineTrack);
