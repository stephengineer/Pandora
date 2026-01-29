"use client";

import { useRef, useEffect, useState } from "react";

interface ResizerProps {
  onResize: (delta: number) => void;
  direction: "horizontal" | "vertical";
  className?: string;
}

export default function Resizer({ onResize, direction, className = "" }: ResizerProps) {
  const [isDragging, setIsDragging] = useState(false);
  const startPosRef = useRef<number>(0);

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
    startPosRef.current = direction === "horizontal" ? e.clientX : e.clientY;
  };

  useEffect(() => {
    if (!isDragging) return;

    const handleMouseMove = (e: MouseEvent) => {
      const currentPos = direction === "horizontal" ? e.clientX : e.clientY;
      const delta = currentPos - startPosRef.current;
      onResize(delta);
      startPosRef.current = currentPos;
    };

    const handleMouseUp = () => {
      setIsDragging(false);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isDragging, onResize, direction]);

  return (
    <div
      onMouseDown={handleMouseDown}
      className={`
        group relative flex-shrink-0
        ${direction === "horizontal"
          ? "cursor-col-resize w-1 hover:w-1"
          : "cursor-row-resize h-1 hover:h-1"
        }
        transition-all duration-150
        ${isDragging
          ? "bg-[var(--accent-primary)]"
          : "bg-[var(--border-subtle)] hover:bg-[var(--accent-primary)]/50"
        }
        ${className}
      `}
    >
      {/* Visual indicator on hover/drag */}
      <div
        className={`
          absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity
          ${direction === "horizontal"
            ? "w-1 bg-gradient-to-b from-transparent via-[var(--accent-primary)] to-transparent"
            : "h-1 bg-gradient-to-r from-transparent via-[var(--accent-primary)] to-transparent"
          }
          ${isDragging ? "opacity-100" : ""}
        `}
      />
      {/* Expanded hit area for easier grabbing */}
      <div
        className={`
          absolute
          ${direction === "horizontal"
            ? "-left-1 -right-1 top-0 bottom-0"
            : "left-0 right-0 -top-1 -bottom-1"
          }
        `}
      />
    </div>
  );
}
