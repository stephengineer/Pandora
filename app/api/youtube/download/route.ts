import { NextRequest, NextResponse } from "next/server";
import { exec } from "child_process";
import { promisify } from "util";
import * as fs from "fs";
import * as path from "path";
import { tmpdir } from "os";

const execAsync = promisify(exec);

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { youtube_url } = body;

    if (!youtube_url) {
      return NextResponse.json(
        { error: "Missing youtube_url" },
        { status: 400 }
      );
    }

    // Validate YouTube URL format
    const youtubeRegex = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/;
    const match = youtube_url.match(youtubeRegex);

    if (!match) {
      return NextResponse.json(
        { error: "Invalid YouTube URL format" },
        { status: 400 }
      );
    }

    const videoId = match[1];
    const outputPath = path.join(tmpdir(), `youtube_${videoId}_${Date.now()}.mp4`);

    try {
      // Try to download using yt-dlp
      // Check if yt-dlp is available
      try {
        await execAsync("yt-dlp --version");
      } catch {
        // yt-dlp not found, return error
        return NextResponse.json(
          {
            error: "yt-dlp is not installed on the server",
            video_id: videoId,
            message: "Please install yt-dlp on your server to enable YouTube video downloads.\n\nInstallation:\n  pip install yt-dlp\n  or\n  brew install yt-dlp",
          },
          { status: 501 } // Not Implemented
        );
      }

      // Download the video
      // Using flags to avoid bot detection and ensure JS execution
      console.log(`Downloading YouTube video: ${youtube_url}`);

      const originalCookiesPath = path.join(process.cwd(), "cookies.txt");
      let cookieArg = "";
      let tempCookiesPath = "";

      // Use cookies if they exist
      if (fs.existsSync(originalCookiesPath)) {
        try {
          // Copy to temp file to ensure it's writable (yt-dlp tries to update cookies)
          tempCookiesPath = path.join(tmpdir(), `cookies_${Date.now()}.txt`);
          fs.copyFileSync(originalCookiesPath, tempCookiesPath);
          console.log(`Copied cookies to temporary file: ${tempCookiesPath}`);
          cookieArg = `--cookies "${tempCookiesPath}"`;
        } catch (cookieError) {
          console.warn("Failed to copy cookies file:", cookieError);
          // Fallback to original path if copy fails (though might fail later if not writable)
          cookieArg = `--cookies "${originalCookiesPath}"`;
        }
      }

      try {
        await execAsync(
          `yt-dlp -f "best[ext=mp4]/best" -o "${outputPath}" --js-runtimes "node" ${cookieArg} "${youtube_url}"`
        );
      } finally {
        // Clean up temp cookies file
        if (tempCookiesPath && fs.existsSync(tempCookiesPath)) {
          try {
            fs.unlinkSync(tempCookiesPath);
          } catch (e) {
            console.error("Failed to delete temp cookies file:", e);
          }
        }
      }

      // Check if file was created
      if (!fs.existsSync(outputPath)) {
        throw new Error("Downloaded file not found");
      }

      // Read the video file
      const videoBuffer = fs.readFileSync(outputPath);
      const videoBase64 = videoBuffer.toString("base64");

      // Get file size for validation
      const stats = fs.statSync(outputPath);
      const fileSizeMB = stats.size / (1024 * 1024);

      // Clean up temporary file
      fs.unlinkSync(outputPath);

      // Check file size (limit to 500MB to avoid memory issues)
      if (fileSizeMB > 500) {
        return NextResponse.json(
          {
            error: "Downloaded video is too large",
            message: `Video size is ${fileSizeMB.toFixed(2)}MB. Maximum allowed size is 500MB.`,
          },
          { status: 413 } // Payload Too Large
        );
      }

      // Return the video data
      return NextResponse.json({
        video_data: videoBase64,
        mime_type: "video/mp4",
        filename: `${videoId}.mp4`,
        size: stats.size,
      });
    } catch (downloadError) {
      // Clean up on error
      if (fs.existsSync(outputPath)) {
        try {
          fs.unlinkSync(outputPath);
        } catch (e) {
          // Ignore cleanup errors
        }
      }

      // Check if it's a yt-dlp not found error
      // Check if it's a command not found error
      // The initial check at the top should catch this, but just in case
      if (downloadError instanceof Error) {
        // Check if it's a command not found error
        if (downloadError.message.includes("command not found") ||
          downloadError.message.includes("No such file or directory") ||
          (downloadError as any).code === 127) {
          return NextResponse.json(
            {
              error: "yt-dlp is not installed or not in PATH",
              video_id: videoId,
              message: "Please install yt-dlp on your server to enable YouTube video downloads.",
            },
            { status: 501 }
          );
        }

        // Check for bot detection/sign-in requirement
        if (downloadError.message.includes("Sign in to confirm") ||
          downloadError.message.includes("bot")) {
          return NextResponse.json(
            {
              error: "YouTube authentication failed (Bot Detection)",
              video_id: videoId,
              message: "Server IP is blocked by YouTube. Please add a valid 'cookies.txt' file to the project root directory.",
            },
            { status: 403 }
          );
        }
      }

      // For other errors, log stderr if available for debugging
      console.error("yt-dlp execution failed:", downloadError);
      throw downloadError;
    }
  } catch (error) {
    console.error("YouTube download error:", error);
    return NextResponse.json(
      {
        error: "Failed to download YouTube video",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
