# AGENTS.md - Video Annotation Platform

Instructions for AI agents working in this codebase.

## Quick Reference

### Build/Run Commands
```bash
npm install          # Install dependencies
npm run dev          # Start development server (http://localhost:3000)
npm run build        # Production build
npm run start        # Start production server
npm run lint         # Run ESLint (next/core-web-vitals config)
```

### External Dependencies
```bash
brew install yt-dlp  # Required for YouTube video downloads
brew install ffmpeg  # Required for ASR audio extraction
```

### No Test Framework Configured
This project does not have a test framework set up. No `npm test` command available.

---

## Project Overview

A Next.js 14 video annotation tool for training AI editing Copilots. Features:
- Video upload (MP4/MOV/WebM) and YouTube integration
- AI-powered frame/video analysis via Gemini API
- ASR transcript extraction via Doubao API
- IndexedDB-based local storage

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Framework | Next.js 14 (App Router) |
| Language | TypeScript (strict mode) |
| Styling | Tailwind CSS |
| State | Zustand |
| Storage | IndexedDB (browser) |
| AI | Google Gemini API (gemini-3-flash-preview) |
| ASR | Doubao (Volcano Engine) API |

---

## Project Structure

```
Pandora/
├── app/
│   ├── api/                    # API routes
│   │   ├── gemini/
│   │   │   ├── analyze/        # Single frame analysis
│   │   │   └── analyze-video/  # Full video analysis
│   │   ├── youtube/download/   # YouTube download
│   │   └── doubao/asr/         # ASR extraction
│   ├── page.tsx                # Main page (1300+ lines)
│   ├── layout.tsx              # Root layout
│   └── globals.css             # Global styles
├── components/
│   ├── VideoPlayer.tsx         # Video player (HTML5 + YouTube)
│   ├── TimelineBar.tsx         # Timeline with thumbnails
│   ├── AnnotationForm.tsx      # Annotation editing form
│   ├── AnnotationList.tsx      # Annotation list + JSON import/export
│   ├── FrameThumbnail.tsx      # Thumbnail component
│   └── Resizer.tsx             # Panel resizer
├── lib/
│   ├── types.ts                # TypeScript type definitions
│   ├── storage.ts              # IndexedDB wrapper (AnnotationStorage class)
│   ├── thumbnailExtractor.ts   # Video thumbnail extraction
│   └── thumbnailUtils.ts       # Thumbnail utilities
├── store/
│   └── annotationStore.ts      # Zustand state management
└── package.json
```

---

## Code Style Guidelines

### TypeScript
- **Strict mode enabled** (`"strict": true` in tsconfig.json)
- Target ES2020, module resolution: bundler
- Path alias: `@/*` maps to project root

### Imports
```typescript
// 1. React/Next imports
import { useState, useEffect, useRef } from "react";
import { NextRequest, NextResponse } from "next/server";

// 2. Store imports
import { useAnnotationStore } from "@/store/annotationStore";

// 3. Lib/utils imports
import { storage } from "@/lib/storage";

// 4. Type imports (use 'import type' for type-only imports)
import type { VideoMetadata, AnnotationRecord } from "@/lib/types";

// 5. Component imports
import VideoPlayer from "@/components/VideoPlayer";
```

### Naming Conventions
| Item | Convention | Example |
|------|------------|---------|
| Files | PascalCase for components, camelCase for utils | `VideoPlayer.tsx`, `storage.ts` |
| Components | PascalCase | `AnnotationForm`, `TimelineBar` |
| Functions | camelCase | `handleFileUpload`, `extractVoiceoverASR` |
| Types/Interfaces | PascalCase | `AnnotationRecord`, `VideoMetadata` |
| Type aliases | PascalCase with `Type` suffix | `TransitionType`, `SfxEmotionType` |
| Constants | SCREAMING_SNAKE_CASE | `DB_NAME`, `STORE_VIDEOS` |

### Components
- Use `"use client"` directive for client components
- Default exports for page components
- Named exports acceptable for utility components
- Props destructuring in function signature

```typescript
"use client";

export default function ComponentName() {
  const { storeValue, storeAction } = useAnnotationStore();
  // ...
}
```

### State Management (Zustand)
- Single store in `store/annotationStore.ts`
- Actions defined inline with state
- Use selectors for derived state

### Error Handling
```typescript
try {
  await storage.saveAnnotation(annotation);
} catch (error) {
  console.error("Save error:", error);
  alert("Failed to save annotation");
}
```

### API Routes
- Use `NextRequest`/`NextResponse` from `next/server`
- Return early for validation errors
- Graceful fallback to mock data when API keys missing

```typescript
export async function POST(request: NextRequest) {
  const body = await request.json();
  
  if (!body.required_field) {
    return NextResponse.json(
      { error: "Missing required field" },
      { status: 400 }
    );
  }
  // ...
}
```

### Styling (Tailwind CSS)
- Inline Tailwind classes preferred
- Use `clsx` and `tailwind-merge` for conditional classes
- Dark theme default (bg-gray-900, text-white)

---

## Key Types

```typescript
// Main annotation record structure
interface AnnotationRecord {
  video_id: string;
  video_name: string;
  fps: number;
  t_sec: number;
  frame_index: number;
  ai: AIAnnotation;
  human: HumanAnnotation;
  created_at: string;
}

// User actions
type UserNextAction = "ADD_BROLL" | "ADD_TRANSITION" | "TEXT_OVERLAY" | "PAN_ZOOM" | "OTHER";

// Export format
interface ExportData {
  schema: "video_annotation_v1";
  video: { video_id, name, fps, youtube_url? };
  annotations: AnnotationRecord[];
  full_video_asr?: string;
  full_video_summary?: string;
  user_profile?: UserProfile;
}
```

---

## Environment Variables

Required in `.env.local`:
```bash
GEMINI_API_KEY=your_key          # For AI analysis (optional - uses mock if missing)
DOUBAO_APP_ID=your_id            # For ASR (optional)
DOUBAO_ACCESS_KEY=your_key       # For ASR (optional)
DOUBAO_RESOURCE_ID=your_id       # For ASR (optional)
```

---

## Common Patterns

### IndexedDB Storage
```typescript
// Initialize
await storage.init();

// CRUD operations
await storage.saveVideo(metadata);
await storage.saveAnnotation(annotation);
const annotations = await storage.getAnnotations(videoId);
await storage.deleteAnnotation(videoId, tSec);
```

### Blob URL Management
```typescript
// Create
const url = URL.createObjectURL(file);

// Cleanup on unmount
useEffect(() => {
  return () => {
    if (video.url?.startsWith('blob:')) {
      URL.revokeObjectURL(video.url);
    }
  };
}, []);
```

### Time/Frame Conversion
```typescript
const frameIndex = Math.floor(time * fps);
const time = frameIndex / fps;
```

---

## ESLint Configuration

Uses `next/core-web-vitals` preset. Key rules:
- React hooks dependencies enforced
- Unused variables warned (not errored)
- `eslint-disable-next-line` acceptable for intentional violations

---

## Notes for AI Agents

1. **No tests** - Be extra careful with changes. Verify with `npm run lint` and `npm run build`.

2. **Large files** - `app/page.tsx` is 1300+ lines. Consider component extraction if modifying.

3. **Chinese comments** - Some comments in Chinese. Preserve existing language or translate consistently.

4. **Mock data fallback** - API routes return mock data when keys missing. Don't assume real API responses.

5. **Browser-only storage** - IndexedDB only works in browser. No SSR for storage operations.

6. **Video file handling** - Files stored as Blobs in IndexedDB. URL.createObjectURL for playback.
