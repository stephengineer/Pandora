"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { useAnnotationStore } from "@/store/annotationStore";

interface VideoPlayerProps {
  onTimeUpdate?: (time: number) => void;
  videoRef?: React.RefObject<HTMLVideoElement>;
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

// 生成 YouTube embed URL
function getYouTubeEmbedUrl(videoId: string, startTime: number = 0): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `https://www.youtube.com/embed/${videoId}?enablejsapi=1&playsinline=1${origin ? `&origin=${origin}` : ""}&start=${Math.floor(startTime)}`;
}

export default function VideoPlayer({ onTimeUpdate, videoRef: externalVideoRef }: VideoPlayerProps) {
  const internalVideoRef = useRef<HTMLVideoElement>(null);
  const videoRef = externalVideoRef || internalVideoRef;
  const youtubeIframeRef = useRef<HTMLIFrameElement>(null);
  const {
    currentVideo,
    currentTime,
    isPlaying,
    setCurrentTime,
    setIsPlaying,
    setFps,
    setCurrentVideo,
  } = useAnnotationStore();
  const [isYouTube, setIsYouTube] = useState(false);
  const [youtubeVideoId, setYoutubeVideoId] = useState<string | null>(null);
  const youtubeTimeUpdateIntervalRef = useRef<number | null>(null);

  // 同步播放状态
  useEffect(() => {
    if (!currentVideo) return;

    if (isYouTube && youtubeIframeRef.current) {
      // YouTube iframe API 控制
      const iframe = youtubeIframeRef.current;
      const message = isPlaying
        ? JSON.stringify({ event: "command", func: "playVideo" })
        : JSON.stringify({ event: "command", func: "pauseVideo" });
      iframe.contentWindow?.postMessage(message, "*");
    } else {
      const video = videoRef.current;
      if (!video) return;

      if (isPlaying && video.paused) {
        video.play();
      } else if (!isPlaying && !video.paused) {
        video.pause();
      }
    }
  }, [isPlaying, currentVideo, isYouTube, videoRef]);

  // 同步时间 - 当 currentTime 从外部改变时（如点击时间轴）
  const lastSeekTimeRef = useRef<number>(-1);
  const isSeekingRef = useRef<boolean>(false);
  const [youtubeDuration, setYoutubeDuration] = useState<number>(0);
  const [iframeStartTime, setIframeStartTime] = useState<number>(0);
  
  useEffect(() => {
    if (!currentVideo) return;

    if (isYouTube && youtubeIframeRef.current && youtubeVideoId) {
      // 检查是否是用户主动跳转（时间差异较大）
      const timeDiff = Math.abs(currentTime - lastSeekTimeRef.current);
      // 如果时间差异大于 0.2 秒，认为是用户主动跳转
      if (timeDiff > 0.2 && !isSeekingRef.current) {
        isSeekingRef.current = true;
        lastSeekTimeRef.current = currentTime;
        
        // 如果时间差异很大（超过 30 秒），重新加载 iframe 以确保正确跳转
        // 否则使用 seekTo 命令
        if (timeDiff > 30) {
          setIframeStartTime(currentTime);
        } else {
          const iframe = youtubeIframeRef.current;
          if (iframe && iframe.contentWindow) {
            // 先暂停视频以确保跳转时显示正确画面
            const wasPlaying = isPlaying;
            if (wasPlaying) {
              const pauseMessage = JSON.stringify({
                event: "command",
                func: "pauseVideo",
              });
              iframe.contentWindow.postMessage(pauseMessage, "*");
            }
            
            // 等待暂停完成后再跳转
            setTimeout(() => {
              if (iframe.contentWindow) {
                // YouTube iframe API 跳转时间
                const seekTime = Math.max(0, currentTime);
                const seekMessage = JSON.stringify({
                  event: "command",
                  func: "seekTo",
                  args: [seekTime, true],
                });
                iframe.contentWindow.postMessage(seekMessage, "*");
                
                // 如果之前正在播放，跳转后稍等再恢复播放
                if (wasPlaying) {
                  setTimeout(() => {
                    if (iframe.contentWindow) {
                      const playMessage = JSON.stringify({
                        event: "command",
                        func: "playVideo",
                      });
                      iframe.contentWindow.postMessage(playMessage, "*");
                    }
                  }, 800);
                }
              }
            }, 200);
          }
        }
        
        // 重置 seeking 标志
        setTimeout(() => {
          isSeekingRef.current = false;
        }, 1000);
      }
    } else {
      const video = videoRef.current;
      if (!video) return;

      if (Math.abs(video.currentTime - currentTime) > 0.1) {
        video.currentTime = currentTime;
        lastSeekTimeRef.current = currentTime;
      }
    }
  }, [currentTime, currentVideo, isYouTube, youtubeVideoId, isPlaying, videoRef]);

  // 检测是否是 YouTube URL 并设置视频源
  useEffect(() => {
    if (!currentVideo) return;

    console.log("[VideoPlayer] currentVideo:", {
      video_id: currentVideo.video_id,
      name: currentVideo.name,
      url: currentVideo.url?.substring(0, 60) + "...",
      youtube_url: currentVideo.youtube_url,
      file_size: currentVideo.file?.size,
    });

    const isYoutube = isYouTubeUrl(currentVideo.url);
    console.log("[VideoPlayer] isYouTube:", isYoutube);
    setIsYouTube(isYoutube);

    if (isYoutube) {
      const videoId = extractYouTubeId(currentVideo.url);
      setYoutubeVideoId(videoId);
      setFps(currentVideo.fps || 30);
    } else {
      const video = videoRef.current;
      if (!video) return;

      video.src = currentVideo.url;
      video.load();

      // 获取 FPS（从元数据或默认值）
      video.addEventListener("loadedmetadata", () => {
        // 尝试从视频元数据获取 FPS，如果没有则使用默认值
        // 注意：HTML5 video API 不直接提供 FPS，这里使用默认值或用户输入
        setFps(currentVideo.fps || 30);
      });
    }
  }, [currentVideo, setFps, videoRef]);

  // YouTube iframe 时间更新监听
  useEffect(() => {
    if (!isYouTube || !youtubeIframeRef.current || !youtubeVideoId) return;

    let lastUpdateTime = 0;
    let isPlayingState = false;

    // 监听 YouTube iframe 的消息
    const handleMessage = (event: MessageEvent) => {
      // 验证消息来源
      if (event.origin !== "https://www.youtube.com") return;

      try {
        // YouTube iframe API 可能发送字符串或对象
        let data;
        if (typeof event.data === "string") {
          try {
            data = JSON.parse(event.data);
          } catch {
            // 可能是其他格式的消息，忽略
            return;
          }
        } else {
          data = event.data;
        }

        // 处理不同的事件类型
        if (data.event === "onStateChange") {
          // 播放状态变化: 0=ended, 1=playing, 2=paused, 3=buffering, 5=cued
          const newPlayingState = data.info === 1;
          if (newPlayingState !== isPlayingState) {
            isPlayingState = newPlayingState;
            setIsPlaying(newPlayingState);
          }
        } else if (data.event === "onVideoProgress") {
          // 视频进度更新
          if (data.info && typeof data.info.currentTime === "number") {
            const newTime = data.info.currentTime;
            // 只在时间变化超过 0.1 秒时更新，避免频繁更新
            // 并且不在用户主动跳转时更新（避免循环）
            if (Math.abs(newTime - lastUpdateTime) > 0.1 && !isSeekingRef.current) {
              lastUpdateTime = newTime;
              lastSeekTimeRef.current = newTime; // 同步 lastSeekTimeRef
              setCurrentTime(newTime);
              onTimeUpdate?.(newTime);
            } else if (isSeekingRef.current) {
              // 如果正在跳转，更新 lastSeekTimeRef 但不更新 currentTime
              lastSeekTimeRef.current = newTime;
            }
          }
        } else if (data.event === "onReady") {
          // iframe 准备就绪
          const iframe = youtubeIframeRef.current;
          if (iframe) {
            // 发送监听请求
            const listenMessage = JSON.stringify({
              event: "listening",
              id: youtubeVideoId,
            });
            iframe.contentWindow?.postMessage(listenMessage, "*");
            
            // 请求视频时长
            setTimeout(() => {
              if (iframe.contentWindow) {
                const durationMessage = JSON.stringify({
                  event: "command",
                  func: "getDuration",
                });
                iframe.contentWindow.postMessage(durationMessage, "*");
              }
            }, 500);
          }
        } else if (data.event === "onVideoDataChange") {
          // 视频数据变化，可能包含时长信息
          if (data.info && typeof data.info.duration === "number" && data.info.duration > 0) {
            const newDuration = data.info.duration;
            setYoutubeDuration(newDuration);
            // 更新 currentVideo 的时长
            if (currentVideo && Math.abs(currentVideo.duration - newDuration) > 1) {
              const updatedVideo = { ...currentVideo, duration: newDuration };
              setCurrentVideo(updatedVideo);
            }
          }
        } else if (data.event === "infoDelivery" && data.info) {
          // YouTube API 可能通过 infoDelivery 事件返回时长
          if (typeof data.info.duration === "number" && data.info.duration > 0) {
            const newDuration = data.info.duration;
            setYoutubeDuration(newDuration);
            if (currentVideo && Math.abs(currentVideo.duration - newDuration) > 1) {
              const updatedVideo = { ...currentVideo, duration: newDuration };
              setCurrentVideo(updatedVideo);
            }
          }
        }
      } catch (e) {
        // 忽略解析错误
        console.debug("YouTube message parse error:", e);
      }
    };

    window.addEventListener("message", handleMessage);

    // 初始化：发送监听请求
    const iframe = youtubeIframeRef.current;
    if (iframe) {
      // 等待 iframe 加载完成后发送监听请求
      const initTimer = setTimeout(() => {
        if (iframe.contentWindow) {
          const listenMessage = JSON.stringify({
            event: "listening",
            id: youtubeVideoId,
          });
          iframe.contentWindow.postMessage(listenMessage, "*");
        }
      }, 1000);

      // 定期请求播放时间和时长更新
      youtubeTimeUpdateIntervalRef.current = window.setInterval(() => {
        if (iframe.contentWindow && !isSeekingRef.current) {
          // 请求播放时间
          const timeMessage = JSON.stringify({
            event: "command",
            func: "getCurrentTime",
          });
          iframe.contentWindow.postMessage(timeMessage, "*");
          
          // 定期请求视频时长（如果还没有获取到）
          if (youtubeDuration === 0) {
            const durationMessage = JSON.stringify({
              event: "command",
              func: "getDuration",
            });
            iframe.contentWindow.postMessage(durationMessage, "*");
          }
        }
      }, 250); // 每 250ms 更新一次

      return () => {
        clearTimeout(initTimer);
        window.removeEventListener("message", handleMessage);
        if (youtubeTimeUpdateIntervalRef.current !== null) {
          clearInterval(youtubeTimeUpdateIntervalRef.current);
          youtubeTimeUpdateIntervalRef.current = null;
        }
      };
    }

    return () => {
      window.removeEventListener("message", handleMessage);
      if (youtubeTimeUpdateIntervalRef.current !== null) {
        clearInterval(youtubeTimeUpdateIntervalRef.current);
        youtubeTimeUpdateIntervalRef.current = null;
      }
    };
  }, [isYouTube, youtubeVideoId, setCurrentTime, setIsPlaying, onTimeUpdate, youtubeDuration, currentVideo, setCurrentVideo]);

  // 使用 timeupdate 事件进行时间更新（仅用于本地视频）
  // 不再使用 requestVideoFrameCallback 以避免频繁抽帧请求
  useEffect(() => {
    if (isYouTube) return; // YouTube 视频使用不同的更新机制

    const video = videoRef.current;
    if (!video || !currentVideo) return;

    // 使用 timeupdate 事件更新，避免频繁的帧回调
    const handleTimeUpdate = () => {
      const time = video.currentTime;
      setCurrentTime(time);
      onTimeUpdate?.(time);
    };

    video.addEventListener("timeupdate", handleTimeUpdate);
    return () => {
      video.removeEventListener("timeupdate", handleTimeUpdate);
    };
  }, [currentVideo, onTimeUpdate, setCurrentTime, isYouTube, videoRef]);

  // 播放/暂停
  const togglePlay = useCallback(() => {
    if (isYouTube && youtubeIframeRef.current) {
      const iframe = youtubeIframeRef.current;
      const message = isPlaying
        ? JSON.stringify({ event: "command", func: "pauseVideo" })
        : JSON.stringify({ event: "command", func: "playVideo" });
      iframe.contentWindow?.postMessage(message, "*");
      setIsPlaying(!isPlaying);
    } else {
      const video = videoRef.current;
      if (!video) return;

      if (video.paused) {
        video.play();
        setIsPlaying(true);
      } else {
        video.pause();
        setIsPlaying(false);
      }
    }
  }, [isYouTube, isPlaying, setIsPlaying, videoRef]);

  // 逐帧前进
  const stepForward = useCallback(() => {
    const video = videoRef.current;
    if (!video || !currentVideo) return;

    const fps = currentVideo.fps || 30;
    const frameTime = 1 / fps;
    video.currentTime = Math.min(
      video.currentTime + frameTime,
      video.duration
    );
    setCurrentTime(video.currentTime);
  }, [currentVideo, videoRef, setCurrentTime]);

  // 逐帧后退
  const stepBackward = useCallback(() => {
    const video = videoRef.current;
    if (!video || !currentVideo) return;

    const fps = currentVideo.fps || 30;
    const frameTime = 1 / fps;
    video.currentTime = Math.max(video.currentTime - frameTime, 0);
    setCurrentTime(video.currentTime);
  }, [currentVideo, videoRef, setCurrentTime]);

  // 跳转时间
  const seekTo = useCallback((time: number) => {
    const video = videoRef.current;
    if (!video) return;

    video.currentTime = Math.max(0, Math.min(time, video.duration));
    setCurrentTime(video.currentTime);
  }, [videoRef, setCurrentTime]);

  // 暴露方法给父组件
  useEffect(() => {
    if (videoRef.current) {
      (videoRef.current as any).stepForward = stepForward;
      (videoRef.current as any).stepBackward = stepBackward;
      (videoRef.current as any).seekTo = seekTo;
      (videoRef.current as any).togglePlay = togglePlay;
    }
  }, [currentVideo, stepForward, stepBackward, seekTo, togglePlay, videoRef]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const frames = Math.floor((seconds % 1) * (currentVideo?.fps || 30));
    // Format: MM:SS:FF (using colons as requested in reference image style)
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}:${frames.toString().padStart(2, "0")}`;
  };

  if (!currentVideo) {
    return (
      <div className="flex items-center justify-center h-full bg-[var(--background)]">
        <div className="text-center space-y-4 max-w-md px-8">
          {/* Empty state illustration */}
          <div className="w-20 h-20 mx-auto bg-[var(--surface-1)] rounded-2xl flex items-center justify-center">
            <svg className="w-10 h-10 text-[var(--text-muted)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
            </svg>
          </div>
          <div>
            <h3 className="text-lg font-medium text-[var(--text-primary)] mb-2">No video loaded</h3>
            <p className="text-sm text-[var(--text-tertiary)]">Upload a video file or paste a YouTube URL to start annotating</p>
          </div>
          <div className="flex items-center justify-center gap-3 text-xs text-[var(--text-muted)]">
            <span className="flex items-center gap-1">
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              MP4
            </span>
            <span className="flex items-center gap-1">
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              MOV
            </span>
            <span className="flex items-center gap-1">
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              WebM
            </span>
          </div>
        </div>
      </div>
    );
  }

  // 如果视频 URL 为空（可能是存储问题），提示用户重新下载
  if (!currentVideo.url || currentVideo.url === "") {
    return (
      <div className="flex flex-col items-center justify-center h-full bg-[var(--background)] gap-4">
        <div className="w-16 h-16 bg-[var(--color-warning-muted)] rounded-xl flex items-center justify-center">
          <svg className="w-8 h-8 text-[var(--color-warning)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        </div>
        <div className="text-center">
          <p className="text-[var(--text-primary)] font-medium">Video file not available</p>
          {currentVideo.youtube_url && (
            <p className="text-sm text-[var(--text-tertiary)] mt-1">Please re-download using the YouTube button</p>
          )}
        </div>
        <p className="text-xs text-[var(--text-muted)] font-mono">ID: {currentVideo.video_id}</p>
      </div>
    );
  }

  // 如果是 YouTube 视频，显示 iframe
  if (isYouTube && youtubeVideoId) {
    // 使用 key 来强制重新加载 iframe 当需要大幅跳转时
    const iframeKey = iframeStartTime > 0 ? `youtube-${youtubeVideoId}-${Math.floor(iframeStartTime)}` : `youtube-${youtubeVideoId}`;
    
    return (
      <div className="relative w-full h-full bg-gray-900 flex flex-col">
        {/* YouTube 播放器区域 */}
        <div className="flex-1 overflow-hidden min-h-0">
          <iframe
            key={iframeKey}
            ref={youtubeIframeRef}
            src={getYouTubeEmbedUrl(youtubeVideoId, iframeStartTime > 0 ? iframeStartTime : currentTime)}
            className="w-full h-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            title="YouTube video player"
            onLoad={() => {
              // iframe 加载完成后，重置 iframeStartTime
              if (iframeStartTime > 0) {
                setIframeStartTime(0);
              }
              
              // 等待一下再发送监听请求
              setTimeout(() => {
                if (youtubeIframeRef.current && youtubeVideoId) {
                  const iframe = youtubeIframeRef.current;
                  if (iframe.contentWindow) {
                    // 发送监听请求以启用 API 事件
                    const message = JSON.stringify({
                      event: "listening",
                      id: youtubeVideoId,
                      channel: "widget",
                    });
                    iframe.contentWindow.postMessage(message, "*");
                    
                    // 请求视频时长
                    setTimeout(() => {
                      if (iframe.contentWindow) {
                        const durationMessage = JSON.stringify({
                          event: "command",
                          func: "getDuration",
                        });
                        iframe.contentWindow.postMessage(durationMessage, "*");
                      }
                    }, 500);
                  }
                }
              }, 500);
            }}
          />
        </div>
        {/* 控制栏 - 固定在底部 */}
        <div className="flex-shrink-0 py-3 flex justify-center gap-2 bg-gray-900/80">
          <button
            onClick={() => {
              const newTime = Math.max(0, currentTime - (1 / (currentVideo.fps || 30)));
              setCurrentTime(newTime);
            }}
            className="px-4 py-2 bg-gray-800 text-white rounded hover:bg-gray-700"
            title="逐帧后退 (Left)"
          >
            ⏮
          </button>
          <button
            onClick={togglePlay}
            className="px-4 py-2 bg-gray-800 text-white rounded hover:bg-gray-700"
            title="播放/暂停 (Space)"
          >
            {isPlaying ? "⏸" : "▶"}
          </button>
          <button
            onClick={() => {
              const newTime = Math.min(
                currentVideo.duration || 0,
                currentTime + (1 / (currentVideo.fps || 30))
              );
              setCurrentTime(newTime);
            }}
            className="px-4 py-2 bg-gray-800 text-white rounded hover:bg-gray-700"
            title="逐帧前进 (Right)"
          >
            ⏭
          </button>
        </div>
      </div>
    );
  }

  // 本地视频文件
  return (
    <div className="relative w-full h-full bg-[var(--background)] flex flex-col group">
      {/* Video area */}
      <div className="absolute top-0 left-0 right-0 bottom-14 overflow-hidden">
        <video
          ref={videoRef}
          className="w-full h-full object-contain"
          controls={false}
          playsInline
        />
      </div>

      {/* Control bar - glass effect */}
      <div className="absolute bottom-0 left-0 w-full h-14 flex items-center justify-between px-5 glass border-t border-[var(--border-subtle)] z-10">
        {/* Left side: Time Display */}
        <div className="flex items-center gap-1 min-w-[140px]">
          <span className="font-mono text-sm text-[var(--accent-primary)] tabular-nums">{formatTime(currentTime)}</span>
          <span className="text-[var(--text-muted)] text-xs mx-1">/</span>
          <span className="font-mono text-sm text-[var(--text-tertiary)] tabular-nums">{formatTime(currentVideo.duration || 0)}</span>
        </div>

        {/* Center: Playback Controls */}
        <div className="flex items-center justify-center gap-3 absolute left-1/2 transform -translate-x-1/2">
          <button
            onClick={stepBackward}
            className="p-2 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-1)] rounded-lg transition-all"
            title="Step Backward (Left)"
          >
            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
              <path d="M11 19V5l-7 7 7 7zm9 0V5l-7 7 7 7z"/>
            </svg>
          </button>

          <button
            onClick={togglePlay}
            className="p-3 bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-[var(--background)] rounded-full transition-all shadow-lg hover:shadow-glow hover:scale-105"
            title="Play/Pause (Space)"
          >
            {isPlaying ? (
              <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>
              </svg>
            ) : (
              <svg className="w-5 h-5 ml-0.5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M8 5v14l11-7z"/>
              </svg>
            )}
          </button>

          <button
            onClick={stepForward}
            className="p-2 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-1)] rounded-lg transition-all"
            title="Step Forward (Right)"
          >
            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
              <path d="M4 19l7-7-7-7v14zm9-14v14l7-7-7-7z"/>
            </svg>
          </button>
        </div>

        {/* Right side: Keyboard hints */}
        <div className="flex items-center gap-2 min-w-[140px] justify-end">
          <div className="hidden md:flex items-center gap-1.5 text-2xs text-[var(--text-muted)]">
            <kbd className="px-1.5 py-0.5 bg-[var(--surface-1)] rounded text-[var(--text-tertiary)] font-mono">Space</kbd>
            <span>play</span>
            <span className="mx-1">·</span>
            <kbd className="px-1.5 py-0.5 bg-[var(--surface-1)] rounded text-[var(--text-tertiary)] font-mono">←→</kbd>
            <span>frame</span>
          </div>
        </div>
      </div>
    </div>
  );
}
