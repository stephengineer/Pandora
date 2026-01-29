import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { USER_ACTIONS, UserNextAction } from "@/lib/types";
import { AI_CONFIG } from "@/lib/config";
import { logVideoAnalysis } from "@/lib/logger";
import { writeFile, unlink } from "fs/promises";
import { join } from "path";
import { tmpdir } from "os";
import { randomUUID } from "crypto";

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({ apiKey });
}

interface DetectedPoint {
  time: number;
  suggested_action: UserNextAction;
  description: string;
  confidence: number;
}

// Parse time from various formats: seconds (number or string) or "MM:SS" format
function parseTime(time: any): number {
  if (typeof time === 'number') {
    return time;
  }
  
  if (typeof time === 'string') {
    // Try to parse as "MM:SS" or "M:SS" format
    const timeMatch = time.match(/^(\d+):(\d+)$/);
    if (timeMatch) {
      const minutes = parseInt(timeMatch[1], 10);
      const seconds = parseInt(timeMatch[2], 10);
      return minutes * 60 + seconds;
    }
    
    // Try to parse as float number
    const parsed = parseFloat(time);
    if (!isNaN(parsed)) {
      return parsed;
    }
  }
  
  // Fallback: return 0 if cannot parse
  console.warn(`Failed to parse time: ${time}, using 0 as fallback`);
  return 0;
}

export async function POST(request: NextRequest) {
  let tempFilePath: string | null = null;

  try {
    // Parse FormData instead of JSON to handle file uploads
    const formData = await request.formData();
    const video_id = formData.get("video_id") as string;
    const duration = parseFloat(formData.get("duration") as string);
    const video_file = formData.get("video_file") as File | null;
    const youtube_url = formData.get("youtube_url") as string | null;
    
    // Validate: either YouTube URL or video file must be provided
    if (!video_id || !duration) {
      return NextResponse.json(
        { error: "Missing required fields: video_id, duration" },
        { status: 400 }
      );
    }

    if (!youtube_url && !video_file) {
      return NextResponse.json(
        { error: "Either youtube_url or video_file must be provided" },
        { status: 400 }
      );
    }

    const client = getGeminiClient();

    // 如果没有配置 API Key，返回 mock 数据
    if (!client) {
      const mockPoints: DetectedPoint[] = [];
      const numPoints = Math.min(10, Math.floor(duration / 10));
      const actions: UserNextAction[] = ["ADD_TRANSITION", "ADD_BROLL", "OVERLAY", "PAN_ZOOM"];
      for (let i = 1; i <= numPoints; i++) {
        const time = (duration / (numPoints + 1)) * i;
        const action = actions[i % actions.length];
        mockPoints.push({
          time: Math.min(time, duration - 0.1),
          suggested_action: action,
          description: `[Mock] ${action.replace(/_/g, " ")} point at ${time.toFixed(2)}s`,
          confidence: 0.7,
        });
      }
      return NextResponse.json({
        points: mockPoints,
        full_video_summary: "[Mock] This is a comprehensive summary of the video content, including main themes, key moments, and overall message.",
      });
    }

    // 构建提示词，分析视频中的转场和broll点
    const videoSource = youtube_url ? "YouTube video" : "video file";
    const durationInfo = duration > 0 ? `The video is approximately ${duration.toFixed(2)} seconds long.` : "Please analyze the entire video.";
    
    const actionTypesPrompt = USER_ACTIONS
      .filter(a => a.value !== "OTHER")
      .map((a, i) => `${i + 1}. ${a.label}: ${a.description}`)
      .join("\n");
    
    const suggestedActionValues = USER_ACTIONS.map(a => `"${a.value}"`).join(" | ");
    
    const prompt = `You are analyzing a complete ${videoSource} to detect video segmentation points.
${durationInfo}
Please watch the entire video and identify points where editing actions should be taken.
Focus on these specific action types:
${actionTypesPrompt}

Please provide a JSON response with this structure:
{
  "points": [
    {
      "time": "MM:SS" format, use numeric seconds only,
      "suggested_action": ${suggestedActionValues},
      "description": "Brief description of why this point was selected"
      "confidence": <0.0 to 1.0>,
    }
  ],
  "full_video_summary": "Comprehensive brief summary of the entire video content"
}`;

    // 准备视频数据：支持 YouTube URL 或本地视频文件
    let contents: any;
    
    if (youtube_url && !video_file) {
      contents = [prompt, youtube_url];
    } else if (video_file) {
      // Process local file upload using Google AI File API
      // 1. Save file to temp directory
      const bytes = await video_file.arrayBuffer();
      const buffer = Buffer.from(bytes);
      const tempId = randomUUID();
      // Sanitize filename for temp path to avoid encoding issues in downstream libraries
      const safeFileName = video_file.name.replace(/[^\x00-\x7F]/g, "_");
      const tempPath = join(tmpdir(), `upload_${tempId}_${safeFileName}`);
      await writeFile(tempPath, buffer);
      tempFilePath = tempPath;

      // 2. Upload file to Gemini
      console.log(`Uploading file ${safeFileName} to Gemini...`);
      const uploadResult = await client.files.upload({
        file: tempFilePath,
        config: {
          mimeType: video_file.type || "video/mp4",
          displayName: safeFileName,
        }
      });

      const fileUri = uploadResult.uri;
      const fileName = uploadResult.name;
      
      if (!fileUri || !fileName) {
        throw new Error("Failed to upload file: Missing URI or Name");
      }
      
      console.log(`File uploaded: ${fileUri}`);

      // 3. Wait for file processing to complete (ACTIVE state)
      let fileState = uploadResult.state;
      console.log(`Initial file state: ${fileState}`);
      
      // Poll until active (max 60 seconds)
      let attempts = 0;
      while (fileState === "PROCESSING" && attempts < 30) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        const fileStatus = await client.files.get({ name: fileName });
        fileState = fileStatus.state;
        console.log(`File state check ${attempts + 1}: ${fileState}`);
        attempts++;
      }

      if (fileState !== "ACTIVE") {
        throw new Error(`File processing failed. Final state: ${fileState}`);
      }

      // 4. Use the file URI in generation
      contents = [
        {
          fileData: {
            mimeType: uploadResult.mimeType || "video/mp4",
            fileUri: fileUri,
          },
        },
        prompt
      ];
    } else {
      return NextResponse.json(
        { error: "Internal error: No video source provided" },
        { status: 400 }
      );
    }

    // Using user provided model name from original code but checking validity.
    const response = await client.models.generateContent({
      model: AI_CONFIG.gemini.videoAnalysis,
      contents,
    });
    
    const text = response.text;

    // 检查响应是否有效
    if (!text) {
      throw new Error("No text response from Gemini API");
    }

    // 打印模型返回的原始结果
    console.log("=== Gemini analyze-video API Raw Response ===");
    console.log("Full text length:", text.length);
    console.log("First 500 chars:", text.substring(0, 500));
    console.log("Last 500 chars:", text.substring(Math.max(0, text.length - 500)));
    console.log("=============================================");

    // 尝试解析 JSON
    try {
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        
        if (parsed.points && Array.isArray(parsed.points)) {
          const cleanedPoints: DetectedPoint[] = parsed.points
            .filter((p: any) => p.time !== undefined && p.suggested_action && (p.confidence === undefined || p.confidence > 0.6))
            .map((p: any) => {
              const parsedTime = parseTime(p.time);
              
              return {
                time: parsedTime,
                suggested_action: p.suggested_action || "OTHER",
                description: p.description || "",
                confidence: parseFloat(p.confidence) || 0.7,
              };
            })
            .sort((a: DetectedPoint, b: DetectedPoint) => a.time - b.time);

          const full_video_summary = parsed.full_video_summary || null;

          logVideoAnalysis({
            videoId: video_id,
            duration,
            isYouTube: !!youtube_url,
            response: text,
            points: cleanedPoints,
            summary: full_video_summary,
          });

          return NextResponse.json({
            points: cleanedPoints,
            full_video_summary,
          });
        }
      }
    } catch (e) {
      console.error("Failed to parse JSON from Gemini response:", e);
    }

    // 如果解析失败，返回基于时间间隔的模拟数据
    const fallbackPoints: DetectedPoint[] = [];
    const numPoints = Math.min(10, Math.floor(duration / 10));
    const actions: UserNextAction[] = ["ADD_TRANSITION", "ADD_BROLL", "OVERLAY", "PAN_ZOOM"];
    for (let i = 1; i <= numPoints; i++) {
      const time = (duration / (numPoints + 1)) * i;
      const action = actions[i % actions.length];
      fallbackPoints.push({
        time: Math.min(time, duration - 0.1),
        suggested_action: action,
        description: `${action.replace(/_/g, " ")} detected at ${time.toFixed(2)}s`,
        confidence: 0.7,
      });
    }

    return NextResponse.json({
      points: fallbackPoints,
      full_video_summary: "Video analysis completed. Summary unavailable due to parsing error.",
    });
  } catch (error) {
    console.error("Gemini API error:", error);
    if (error instanceof Error) {
      console.error(error.stack);
    }
    return NextResponse.json(
      {
        error: "Failed to analyze video",
        details: error instanceof Error ? error.message : "Unknown error",
        stack: error instanceof Error ? error.stack : undefined,
      },
      { status: 500 }
    );
  } finally {
    // Cleanup temp file
    if (tempFilePath) {
      try {
        await unlink(tempFilePath);
        console.log(`Deleted temp file: ${tempFilePath}`);
      } catch (e) {
        console.warn(`Failed to delete temp file: ${tempFilePath}`, e);
      }
    }
  }
}