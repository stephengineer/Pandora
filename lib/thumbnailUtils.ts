/**
 * Utility functions for thumbnail loading optimization
 */

import { useEffect, useState, useRef, useCallback } from "react";

/**
 * Debounce hook - delays execution until after wait time has passed
 */
export function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedValue(value);
    }, delay);

    return () => {
      clearTimeout(handler);
    };
  }, [value, delay]);

  return debouncedValue;
}

/**
 * Throttle hook - limits execution to once per wait time
 */
export function useThrottle<T>(value: T, limit: number): T {
  const [throttledValue, setThrottledValue] = useState<T>(value);
  const lastRan = useRef<number>(Date.now());

  useEffect(() => {
    const handler = setTimeout(() => {
      if (Date.now() - lastRan.current >= limit) {
        setThrottledValue(value);
        lastRan.current = Date.now();
      }
    }, limit - (Date.now() - lastRan.current));

    return () => {
      clearTimeout(handler);
    };
  }, [value, limit]);

  return throttledValue;
}

/**
 * Calculate thumbnail interval based on zoom level
 * Higher zoom = smaller interval (more thumbnails)
 * Optimized for wider thumbnails to reduce loading time
 */
export function calculateThumbnailInterval(zoom: number): number {
  // Base interval: 1.5 seconds at 50px/s zoom (increased from 0.5s for wider thumbnails)
  // Scale inversely with zoom
  // At low zoom: ~2 seconds per thumbnail
  // At high zoom: ~0.5 seconds per thumbnail
  const baseInterval = 1.5;
  const baseZoom = 50;
  return Math.max(0.2, baseInterval * (baseZoom / zoom));
}

/**
 * Sort thumbnail positions by distance from center
 * Returns positions sorted from center outward
 */
export function sortByDistance(
  positions: number[],
  center: number
): Array<{ time: number; distance: number; originalIndex: number }> {
  return positions
    .map((time, idx) => ({
      time,
      distance: Math.abs(time - center),
      originalIndex: idx,
    }))
    .sort((a, b) => a.distance - b.distance);
}

/**
 * Resize a data URL image to new dimensions
 */
export function resizeThumbnail(
  dataUrl: string,
  targetWidth: number,
  targetHeight: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext("2d");
      
      if (!ctx) {
        reject(new Error("Cannot get canvas context"));
        return;
      }
      
      // Fill background
      ctx.fillStyle = "#1a1a1a";
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      
      // Calculate aspect ratio to maintain proportions
      const imgAspect = img.width / img.height;
      const canvasAspect = targetWidth / targetHeight;
      
      let drawWidth = targetWidth;
      let drawHeight = targetHeight;
      let drawX = 0;
      let drawY = 0;
      
      if (imgAspect > canvasAspect) {
        // Image is wider, fit to height
        drawHeight = targetHeight;
        drawWidth = targetHeight * imgAspect;
        drawX = (targetWidth - drawWidth) / 2;
      } else {
        // Image is taller, fit to width
        drawWidth = targetWidth;
        drawHeight = targetWidth / imgAspect;
        drawY = (targetHeight - drawHeight) / 2;
      }
      
      ctx.drawImage(img, drawX, drawY, drawWidth, drawHeight);
      resolve(canvas.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => reject(new Error("Failed to load image"));
    img.src = dataUrl;
  });
}
