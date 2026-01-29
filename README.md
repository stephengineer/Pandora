# Pandora - Video Annotation Platform

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Next.js](https://img.shields.io/badge/Next.js-14-black?logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-3.3-38B2AC?logo=tailwind-css)](https://tailwindcss.com/)

A comprehensive video annotation tool for training AI editing Copilots. Features AI-powered analysis, YouTube video support, automatic speech recognition, and detailed annotation management.

![Demo Screenshot](public/homepage.png)

## Features

- **Video Upload** - Support for local video files (MP4/MOV/WebM)
- **YouTube Integration** - Analyze and download YouTube videos directly
- **AI-Powered Analysis** - Frame analysis, transition detection, B-roll suggestions via Gemini API
- **ASR (Speech Recognition)** - Full video transcript extraction via Doubao API
- **Interactive Timeline** - Zoom, thumbnails, and annotation markers
- **Annotation Management** - Create, edit, and export annotations in JSON format
- **Keyboard Shortcuts** - Efficient workflow with hotkeys
- **Local Storage** - IndexedDB for persistent browser-side data

## Quick Start

### Prerequisites

```bash
# Required for YouTube downloads
brew install yt-dlp

# Required for ASR audio extraction  
brew install ffmpeg
```

### Installation

```bash
# Clone the repository
git clone https://github.com/stephengineer/Pandora.git
cd Pandora

# Install dependencies
npm install

# Copy environment template
cp env.example .env.local

# Start development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Environment Variables

Edit `.env.local` with your API keys:

```bash
# Required for AI analysis (falls back to mock data if not set)
GEMINI_API_KEY=your_gemini_api_key_here

# Optional: For ASR transcript extraction
DOUBAO_APP_ID=your_doubao_app_id_here
DOUBAO_ACCESS_KEY=your_doubao_access_key_here
```

> **Note**: Without API keys configured, the system uses mock data - all features remain functional for testing.

## Tech Stack

| Layer | Technology |
|-------|------------|
| Framework | [Next.js 14](https://nextjs.org/) (App Router) |
| Language | [TypeScript](https://www.typescriptlang.org/) |
| Styling | [Tailwind CSS](https://tailwindcss.com/) |
| State | [Zustand](https://zustand-demo.pmnd.rs/) |
| Storage | IndexedDB (browser-side) |
| AI | [Google Gemini API](https://ai.google.dev/) |
| ASR | [Doubao API](https://console.volcengine.com/) (Volcano Engine) |
| Video | yt-dlp, ffmpeg |

## Project Structure

```
Pandora/
├── app/
│   ├── api/
│   │   ├── gemini/
│   │   │   ├── analyze/route.ts        # Single frame AI analysis
│   │   │   └── analyze-video/route.ts  # Full video AI analysis
│   │   ├── youtube/
│   │   │   └── download/route.ts       # YouTube video download
│   │   └── doubao/
│   │       └── asr/route.ts            # ASR transcript extraction
│   ├── page.tsx                        # Main application page
│   ├── layout.tsx                      # Root layout
│   └── globals.css                     # Global styles
├── components/
│   ├── VideoPlayer.tsx                 # Video player (HTML5 + YouTube)
│   ├── TimelineBar.tsx                 # Timeline with thumbnails
│   ├── TimelineTrack.tsx               # Timeline track component
│   ├── AnnotationForm.tsx              # Annotation editing form
│   ├── AnnotationList.tsx              # Annotation list + JSON export
│   ├── FrameThumbnail.tsx              # Thumbnail component
│   └── Resizer.tsx                     # Panel resizer
├── lib/
│   ├── types.ts                        # TypeScript type definitions
│   ├── storage.ts                      # IndexedDB wrapper
│   ├── config.ts                       # Configuration
│   ├── logger.ts                       # Logging utilities
│   ├── thumbnailExtractor.ts           # Video thumbnail extraction
│   └── thumbnailUtils.ts               # Thumbnail utilities
├── store/
│   └── annotationStore.ts              # Zustand state management
├── public/
│   └── icon.svg                        # App icon
├── env.example                         # Environment template
├── Dockerfile                          # Docker configuration
└── package.json
```

## Usage

### Basic Workflow

1. **Upload Video** - Click "Upload Video" or use the YouTube dropdown
2. **Navigate** - Use playback controls or click on the timeline
3. **Annotate** - Click "AI Fill" for auto-analysis or manually annotate
4. **Save** - Click "Save Annotation" or press `S`
5. **Export** - Use JSON menu to export all annotations

### Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Space` | Play/Pause |
| `←` / `→` | Frame backward/forward |
| `Shift + ←/→` | Jump 1 second |
| `S` | Save annotation |
| `Ctrl/Cmd + Wheel` | Zoom timeline |

### Annotation Types

- **ADD_BROLL** - B-roll insertion points with keywords
- **ADD_TRANSITION** - Scene transitions (Fade, Dissolve, Wipe, etc.)
- **TEXT_OVERLAY** - Text overlay insertion points
- **OTHER** - Custom action types

## Deployment

### Docker (Recommended)

```bash
# Build the image
docker build -t pandora .

# Run the container
docker run -p 3000:3000 --env-file .env.local pandora
```

### Vercel

1. Push code to GitHub
2. Import project in Vercel
3. Add environment variables

> **Note**: Server-side features (yt-dlp, ffmpeg) require Docker deployment for full functionality.

## API Reference

### POST `/api/gemini/analyze`

Analyzes a single video frame.

```json
{
  "video_id": "video_xxx",
  "t_sec": 10.5,
  "frame_image_base64": "data:image/jpeg;base64,..."
}
```

### POST `/api/gemini/analyze-video`

Analyzes entire video for transitions and B-roll opportunities.

```json
{
  "video_id": "video_xxx",
  "duration": 120.5,
  "video_base64": "data:video/mp4;base64,..."
}
```

### POST `/api/youtube/download`

Downloads a YouTube video.

```json
{
  "youtube_url": "https://www.youtube.com/watch?v=..."
}
```

### POST `/api/doubao/asr`

Extracts audio and performs speech recognition.

```json
{
  "action": "submit",
  "video_base64": "base64_encoded_video_data",
  "video_mime_type": "video/mp4"
}
```

## Data Format

### Export JSON Schema

```json
{
  "schema": "video_annotation_v1",
  "video": {
    "video_id": "video_xxx",
    "name": "example.mp4",
    "fps": 30,
    "youtube_url": "https://..."
  },
  "annotations": [...],
  "full_video_asr": "Transcript text...",
  "full_video_summary": "Video summary...",
  "user_profile": {
    "age_range": "18-35",
    "gender": "All"
  }
}
```

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

### Development

```bash
npm run dev      # Start development server
npm run build    # Production build
npm run lint     # Run ESLint
```

## Browser Compatibility

Requires a modern browser with support for:
- IndexedDB
- HTML5 Video API
- Canvas API
- File API

Recommended: Chrome, Firefox, Safari, Edge (latest versions)

## Known Limitations

- Large video files may affect loading performance
- IndexedDB storage limits vary by browser (~50% of disk space)
- YouTube download requires `yt-dlp` installed on server
- ASR requires `ffmpeg` for audio extraction

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Acknowledgments

- [Next.js](https://nextjs.org/) - The React Framework
- [Google Gemini](https://ai.google.dev/) - AI Analysis
- [Volcano Engine](https://www.volcengine.com/) - ASR Services
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) - YouTube Downloads
