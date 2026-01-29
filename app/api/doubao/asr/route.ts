import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { exec } from "child_process";
import { promisify } from "util";
import * as fs from "fs";
import * as path from "path";
import { tmpdir } from "os";
import { logASRResult } from "@/lib/logger";

const execAsync = promisify(exec);

// Doubao ASR API endpoints (使用 openspeech-direct.zijieapi.com)
const DOUBAO_SUBMIT_URL = "https://openspeech-direct.zijieapi.com/api/v3/auc/bigmodel/submit";
const DOUBAO_QUERY_URL = "https://openspeech-direct.zijieapi.com/api/v3/auc/bigmodel/query";

// Resource ID is fixed for bigmodel ASR
const DOUBAO_RESOURCE_ID = "volc.bigasr.auc";

// Get Doubao API credentials
function getDoubaoCredentials() {
  const appId = process.env.DOUBAO_APP_ID;
  const accessKey = process.env.DOUBAO_ACCESS_KEY;

  if (!appId || !accessKey) {
    return null;
  }

  return { appId, accessKey };
}

// Download YouTube audio and upload to a temporary file hosting service
// Returns a public URL that Doubao API can access
async function downloadAndUploadYouTubeAudio(youtubeUrl: string): Promise<string> {
  // Check if yt-dlp is available
  try {
    await execAsync("yt-dlp --version");
  } catch {
    throw new Error(
      "yt-dlp is not installed. Please install it:\n  pip install yt-dlp\n  or\n  brew install yt-dlp"
    );
  }

  const tempDir = tmpdir();
  const audioId = randomUUID();
  const audioPath = path.join(tempDir, `youtube_audio_${audioId}.mp3`);

  try {
    // Download audio from YouTube using yt-dlp
    // -x: Extract audio only
    // --audio-format mp3: Convert to MP3
    console.log(`[Doubao ASR] Downloading audio from YouTube: ${youtubeUrl}`);
    await execAsync(
      `yt-dlp -x --audio-format mp3 --audio-quality 128K -o "${audioPath}" "${youtubeUrl}"`,
      { maxBuffer: 50 * 1024 * 1024 } // 50MB buffer
    );

    // Check if file was created
    if (!fs.existsSync(audioPath)) {
      throw new Error("Failed to download audio from YouTube");
    }

    const stats = fs.statSync(audioPath);
    const fileSizeMB = stats.size / 1024 / 1024;
    console.log(`[Doubao ASR] Downloaded audio file: ${fileSizeMB.toFixed(2)}MB`);

    // Upload to tmpfiles.org using Node.js fetch (more reliable than curl)
    console.log("[Doubao ASR] Uploading audio to tmpfiles.org...");
    
    const fileBuffer = fs.readFileSync(audioPath);
    const formData = new FormData();
    formData.append("file", new Blob([fileBuffer], { type: "audio/mpeg" }), `audio_${audioId}.mp3`);

    const uploadResponse = await fetch("https://tmpfiles.org/api/v1/upload", {
      method: "POST",
      body: formData,
    });

    // Clean up local file
    fs.unlinkSync(audioPath);

    if (!uploadResponse.ok) {
      const errorText = await uploadResponse.text();
      console.error("[Doubao ASR] tmpfiles.org error:", errorText);
      throw new Error(`Upload failed: ${uploadResponse.status}`);
    }

    const uploadData = await uploadResponse.json();
    // tmpfiles.org returns { "status": "success", "data": { "url": "https://tmpfiles.org/xxx/file.mp3" } }
    // We need to convert to direct download URL by replacing tmpfiles.org with tmpfiles.org/dl
    let publicUrl = uploadData?.data?.url;
    
    if (!publicUrl || !publicUrl.startsWith("http")) {
      console.error("[Doubao ASR] tmpfiles.org response:", JSON.stringify(uploadData));
      throw new Error("Failed to get URL from tmpfiles.org");
    }
    
    publicUrl = publicUrl.replace("tmpfiles.org/", "tmpfiles.org/dl/");

    console.log(`[Doubao ASR] Audio uploaded successfully: ${publicUrl}`);
    
    return publicUrl;
  } catch (error) {
    if (fs.existsSync(audioPath)) {
      try {
        fs.unlinkSync(audioPath);
      } catch (e) {
      }
    }
    throw new Error(
      `Failed to process YouTube audio: ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }
}

async function processBase64VideoAndUpload(videoBase64: string): Promise<string> {
  const tempDir = tmpdir();
  const baseName = randomUUID();
  const videoPath = path.join(tempDir, `video_${baseName}.mp4`);
  const audioPath = path.join(tempDir, `audio_${baseName}.mp3`);

  try {
    const base64Data = videoBase64.replace(/^data:.*,/, "");
    const buffer = Buffer.from(base64Data, "base64");
    fs.writeFileSync(videoPath, buffer);

    console.log(`[Doubao ASR] Extracting audio from local video file...`);
    try {
      await execAsync(`ffmpeg -i "${videoPath}" -vn -acodec libmp3lame -q:a 4 -y "${audioPath}"`);
    } catch (ffmpegError) {
      console.error("ffmpeg error:", ffmpegError);
      throw new Error("Failed to extract audio using ffmpeg. Ensure ffmpeg is installed.");
    }

    if (!fs.existsSync(audioPath)) {
      throw new Error("Audio extraction failed: Output file not created");
    }

    console.log("[Doubao ASR] Uploading extracted audio to tmpfiles.org...");
    const audioBuffer = fs.readFileSync(audioPath);
    const formData = new FormData();
    formData.append("file", new Blob([audioBuffer], { type: "audio/mpeg" }), `audio_${baseName}.mp3`);

    const uploadResponse = await fetch("https://tmpfiles.org/api/v1/upload", {
      method: "POST",
      body: formData,
    });

    if (!uploadResponse.ok) {
      const errorText = await uploadResponse.text();
      console.error("[Doubao ASR] tmpfiles.org error:", errorText);
      throw new Error(`Upload failed: ${uploadResponse.status} ${uploadResponse.statusText}`);
    }

    const uploadData = await uploadResponse.json();
    let publicUrl = uploadData?.data?.url;

    if (!publicUrl || !publicUrl.startsWith("http")) {
      console.error("[Doubao ASR] tmpfiles.org response:", JSON.stringify(uploadData));
      throw new Error("Failed to get URL from tmpfiles.org");
    }

    publicUrl = publicUrl.replace("tmpfiles.org/", "tmpfiles.org/dl/");
    console.log(`[Doubao ASR] Local audio uploaded: ${publicUrl}`);

    return publicUrl;

  } finally {
    try {
      if (fs.existsSync(videoPath)) fs.unlinkSync(videoPath);
      if (fs.existsSync(audioPath)) fs.unlinkSync(audioPath);
    } catch (e) {
      console.warn("Failed to cleanup temp files:", e);
    }
  }
}

// Submit ASR task to Doubao API
// 参考官方文档: https://www.volcengine.com/docs/6561/1354868
async function submitASRTask(
  audioUrl: string,
  credentials: { appId: string; accessKey: string }
): Promise<{ taskId: string; xTtLogid: string }> {
  const taskId = randomUUID();

  // Prepare headers (根据官方文档)
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Api-App-Key": credentials.appId,
    "X-Api-Access-Key": credentials.accessKey,
    "X-Api-Resource-Id": DOUBAO_RESOURCE_ID,
    "X-Api-Request-Id": taskId,
    "X-Api-Sequence": "-1",
  };

  // Prepare request body (根据官方文档)
  // 参考: https://www.volcengine.com/docs/6561/1354868
  const requestBody = {
    user: {
      uid: "pandora_user",
    },
    audio: {
      url: audioUrl,
    },
    request: {
      model_name: "bigmodel",
      show_utterances: true, // 重要：启用分句信息，获取 utterances 数组
      enable_itn: true,      // 启用逆文本正则化
      enable_punc: true,     // 启用标点符号
      enable_ddc: true,      // 启用顺滑
    },
  };

  try {
    const response = await fetch(DOUBAO_SUBMIT_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(requestBody),
    });

    const responseHeaders = Object.fromEntries(response.headers.entries());
    const statusCode = responseHeaders["x-api-status-code"];
    const xTtLogid = responseHeaders["x-tt-logid"] || "";

    if (statusCode === "20000000") {
      console.log(`[Doubao ASR] Submit task success: taskId=${taskId}, xTtLogid=${xTtLogid}`);
      return { taskId, xTtLogid };
    } else {
      const message = responseHeaders["x-api-message"] || "Unknown error";
      console.error(`[Doubao ASR] Submit task failed: ${statusCode} - ${message}`);
      throw new Error(`Doubao API submit error: ${statusCode} - ${message}`);
    }
  } catch (error) {
    throw new Error(
      `Failed to submit ASR task: ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }
}

// Query ASR results from Doubao API
// 参考 auc_websocket_demo.py 的 query_task 函数
async function queryASRResults(
  taskId: string,
  xTtLogid: string,
  credentials: { appId: string; accessKey: string }
): Promise<{
  status: "success" | "processing" | "failed";
  result?: {
    text: string;
    utterances?: Array<{
      text: string;
      start_time: number;
      end_time: number;
      speaker?: string;
    }>;
  };
  audio_info?: {
    duration: number;
  };
  error_code?: string;
  error_message?: string;
}> {
  // Prepare headers (与 Python demo 一致)
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Api-App-Key": credentials.appId,
    "X-Api-Access-Key": credentials.accessKey,
    "X-Api-Resource-Id": DOUBAO_RESOURCE_ID,
    "X-Api-Request-Id": taskId,
    "X-Tt-Logid": xTtLogid, // 固定传递 x-tt-logid
  };

  try {
    const response = await fetch(DOUBAO_QUERY_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });

    const responseHeaders = Object.fromEntries(response.headers.entries());
    const statusCode = responseHeaders["x-api-status-code"];
    const message = responseHeaders["x-api-message"] || "";

    console.log(`[Doubao ASR] Query task: statusCode=${statusCode}, message=${message}`);

    // Handle different status codes
    // 参考官方文档错误码: https://www.volcengine.com/docs/6561/1354868
    // 20000000: 成功
    // 20000001: 正在处理中
    // 20000002: 任务在队列中
    // 20000003: 静音音频
    if (statusCode === "20000000") {
      // Task finished - success
      const responseData = await response.json();
      
      console.log("[Doubao ASR] Query success, response:", JSON.stringify(responseData, null, 2));
      
      // 根据官方文档解析响应数据结构:
      // {
      //   "audio_info": {"duration": 10000},
      //   "result": {
      //     "text": "整个音频的识别结果文本",
      //     "utterances": [
      //       {"text": "...", "start_time": 0, "end_time": 1705}
      //     ]
      //   }
      // }
      
      let fullText = "";
      const utterances: Array<{
        text: string;
        start_time: number;
        end_time: number;
        speaker?: string;
      }> = [];

      // Parse result from official API response structure
      if (responseData.result) {
        // Get full text
        if (responseData.result.text) {
          fullText = responseData.result.text;
        }
        
        // Get utterances (分句信息)
        if (responseData.result.utterances && Array.isArray(responseData.result.utterances)) {
          for (const utt of responseData.result.utterances) {
            utterances.push({
              text: utt.text || "",
              start_time: utt.start_time || 0,  // 毫秒
              end_time: utt.end_time || 0,      // 毫秒
              speaker: utt.speaker,
            });
          }
        }
      }

      // Fallback: combine utterance texts if no full text
      if (!fullText && utterances.length > 0) {
        fullText = utterances.map((u) => u.text).join("");
      }

      return {
        status: "success",
        result: {
          text: fullText,
          utterances: utterances.length > 0 ? utterances : undefined,
        },
        audio_info: responseData.audio_info,
      };
    } else if (statusCode === "20000001" || statusCode === "20000002") {
      // 20000001: 正在处理中
      // 20000002: 任务在队列中
      return {
        status: "processing",
      };
    } else if (statusCode === "20000003") {
      // 20000003: 静音音频 - 无需重试，直接返回空结果
      console.log("[Doubao ASR] Silent audio detected");
      return {
        status: "success",
        result: {
          text: "",
          utterances: [],
        },
        audio_info: { duration: 0 },
      };
    } else {
      // Task failed - other error codes
      // 常见错误码:
      // 45000001: 请求参数无效
      // 45000002: 空音频
      // 45000006: 无效音频URI（音频下载失败）
      // 45000151: 音频格式不正确
      // 55000031: 服务器繁忙
      console.error(`[Doubao ASR] Query task failed: ${statusCode} - ${message}`);
      return {
        status: "failed",
        error_code: statusCode,
        error_message: message,
      };
    }
  } catch (error) {
    throw new Error(
      `Failed to query ASR results: ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }
}

// Main API route handler
export async function POST(request: NextRequest) {
  try {
    let action, audio_url, youtube_url, video_base64, task_id, x_tt_logid;

    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      action = formData.get("action") as string;
      audio_url = formData.get("audio_url") as string | null;
      youtube_url = formData.get("youtube_url") as string | null;
      task_id = formData.get("task_id") as string | null;
      x_tt_logid = formData.get("x_tt_logid") as string | null;
      
      const videoFile = formData.get("video_file") as File | null;
      if (videoFile) {
        const bytes = await videoFile.arrayBuffer();
        video_base64 = Buffer.from(bytes).toString("base64");
      }
    } else {
      const body = await request.json();
      action = body.action;
      audio_url = body.audio_url;
      youtube_url = body.youtube_url;
      video_base64 = body.video_base64;
      task_id = body.task_id;
      x_tt_logid = body.x_tt_logid;
    }

    // Check credentials
    const credentials = getDoubaoCredentials();
    if (!credentials) {
      // Return mock data if credentials not configured
      if (action === "submit") {
        return NextResponse.json({
          task_id: `mock_${randomUUID()}`,
          x_tt_logid: "mock_logid",
          status: "mock",
          message: "Doubao API credentials not configured. Using mock data.",
        });
      } else if (action === "query") {
        return NextResponse.json({
          status: "success",
          result: {
            text: "[Mock] This is a mock ASR transcript. Please configure Doubao API credentials (DOUBAO_APP_ID, DOUBAO_ACCESS_KEY) to get real results.",
            utterances: [
              {
                text: "[Mock] Mock utterance 1",
                start_time: 0,
                end_time: 2000,
              },
              {
                text: "[Mock] Mock utterance 2",
                start_time: 2000,
                end_time: 4000,
              },
            ],
          },
          audio_info: {
            duration: 4000,
          },
        });
      }
    }

    // Handle submit action
    if (action === "submit") {
      // If youtube_url is provided, download audio and upload to get a public URL
      if (youtube_url) {
        try {
          console.log(`[Doubao ASR] Processing YouTube URL: ${youtube_url}`);
          
          // Download audio and upload to temporary file hosting
          // This is necessary because YouTube direct URLs have IP restrictions
          // and Doubao API cannot access them directly
          const publicAudioUrl = await downloadAndUploadYouTubeAudio(youtube_url);
          
          const { taskId, xTtLogid } = await submitASRTask(publicAudioUrl, credentials!);
          return NextResponse.json({
            task_id: taskId,
            x_tt_logid: xTtLogid,
            status: "submitted",
            message: "ASR task submitted successfully (YouTube audio)",
          });
        } catch (error) {
          console.error("[Doubao ASR] YouTube ASR submission error:", error);
          return NextResponse.json(
            {
              error: "Failed to submit YouTube ASR task",
              details: error instanceof Error ? error.message : "Unknown error",
            },
            { status: 500 }
          );
        }
      }

      // If audio_url is provided directly, use it
      if (audio_url) {
        try {
          const { taskId, xTtLogid } = await submitASRTask(audio_url, credentials!);
          return NextResponse.json({
            task_id: taskId,
            x_tt_logid: xTtLogid,
            status: "submitted",
            message: "ASR task submitted successfully",
          });
        } catch (error) {
          console.error("[Doubao ASR] Submission error:", error);
          return NextResponse.json(
            {
              error: "Failed to submit ASR task",
              details: error instanceof Error ? error.message : "Unknown error",
            },
            { status: 500 }
          );
        }
      }

      if (video_base64) {
        try {
          console.log("[Doubao ASR] Processing local video upload...");
          
          const publicAudioUrl = await processBase64VideoAndUpload(video_base64);
          
          const { taskId, xTtLogid } = await submitASRTask(publicAudioUrl, credentials!);
          
          return NextResponse.json({
            task_id: taskId,
            x_tt_logid: xTtLogid,
            status: "submitted",
            message: "ASR task submitted successfully (Local video audio)",
          });
        } catch (error) {
          console.error("[Doubao ASR] Local video processing error:", error);
          
          return NextResponse.json(
            {
              error: "Failed to process local video",
              details: error instanceof Error ? error.message : "Unknown error",
            },
            { status: 500 }
          );
        }
      }

      return NextResponse.json(
        { error: "Missing required field: audio_url or video_base64" },
        { status: 400 }
      );
    }

    // Handle query action
    if (action === "query") {
      if (!task_id) {
        return NextResponse.json(
          { error: "Missing required field: task_id" },
          { status: 400 }
        );
      }

      // Handle mock/local task IDs - return mock results
      if (task_id.startsWith("local_") || task_id.startsWith("mock_")) {
        return NextResponse.json({
          status: "success",
          result: {
            text: "[Mock] This is a mock ASR transcript because Doubao API requires a publicly accessible audio URL. For real ASR results, please provide an audio_url parameter with a public URL (e.g., from Aliyun OSS, TOS, or other cloud storage).",
            utterances: [
              {
                text: "[Mock] 这是模拟的语音识别结果",
                start_time: 0,
                end_time: 3000,
              },
              {
                text: "[Mock] 豆包 API 需要公开可访问的音频 URL",
                start_time: 3000,
                end_time: 6000,
              },
              {
                text: "[Mock] 请上传音频到云存储并提供 URL",
                start_time: 6000,
                end_time: 9000,
              },
            ],
          },
          audio_info: {
            duration: 9000,
          },
          is_mock: true,
        });
      }

      try {
        const result = await queryASRResults(task_id, x_tt_logid || "", credentials!);
        
        if (result.status === "success" && result.result) {
          logASRResult({
            taskId: task_id,
            source: "url",
            status: "success",
            text: result.result.text,
            utterancesCount: result.result.utterances?.length,
            duration: result.audio_info?.duration,
          });
        } else if (result.status === "failed") {
          logASRResult({
            taskId: task_id,
            source: "url",
            status: "failed",
            errorCode: result.error_code,
            errorMessage: result.error_message,
          });
        }
        
        return NextResponse.json(result);
      } catch (error) {
        console.error("[Doubao ASR] Query error:", error);
        return NextResponse.json(
          {
            error: "Failed to query ASR results",
            details: error instanceof Error ? error.message : "Unknown error",
          },
          { status: 500 }
        );
      }
    }

    return NextResponse.json(
      { error: "Invalid action. Must be 'submit' or 'query'" },
      { status: 400 }
    );
  } catch (error) {
    console.error("[Doubao ASR] API error:", error);
    return NextResponse.json(
      {
        error: "Internal server error",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
