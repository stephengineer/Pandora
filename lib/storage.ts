import type {
  AnnotationRecord,
  VideoMetadata,
  ExportData,
  UserProfile,
} from "./types";

const DB_NAME = "VideoAnnotationDB";
const DB_VERSION = 1;
const STORE_VIDEOS = "videos";
const STORE_ANNOTATIONS = "annotations";

// IndexedDB 封装类
export class AnnotationStorage {
  private db: IDBDatabase | null = null;

  async init(): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        this.db = request.result;
        resolve();
      };

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;

        // 创建视频存储
        if (!db.objectStoreNames.contains(STORE_VIDEOS)) {
          const videoStore = db.createObjectStore(STORE_VIDEOS, {
            keyPath: "video_id",
          });
          videoStore.createIndex("name", "name", { unique: false });
        }

        // 创建标注存储
        if (!db.objectStoreNames.contains(STORE_ANNOTATIONS)) {
          const annotationStore = db.createObjectStore(STORE_ANNOTATIONS, {
            keyPath: "id",
            autoIncrement: true,
          });
          annotationStore.createIndex("video_id", "video_id", {
            unique: false,
          });
          annotationStore.createIndex("t_sec", "t_sec", { unique: false });
        }
      };
    });
  }

  private ensureDB(): IDBDatabase {
    if (!this.db) {
      throw new Error("Database not initialized. Call init() first.");
    }
    return this.db;
  }

  // 保存视频元数据和文件
  async saveVideo(metadata: VideoMetadata): Promise<void> {
    const db = this.ensureDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_VIDEOS], "readwrite");
      const store = transaction.objectStore(STORE_VIDEOS);
      
      // 将 File 对象转换为 Blob 以便存储到 IndexedDB
      const fileBlob = metadata.file instanceof File ? metadata.file : new Blob([metadata.file]);
      
      console.log(`[Storage] Saving video: ${metadata.video_id}, file size: ${(fileBlob.size / 1024 / 1024).toFixed(2)}MB`);
      
      const request = store.put({
        video_id: metadata.video_id,
        name: metadata.name,
        fps: metadata.fps,
        duration: metadata.duration,
        file: fileBlob, // 存储文件 Blob
        fileType: metadata.file.type || 'video/mp4', // 保存文件类型
        fileName: metadata.file.name || metadata.name, // 保存文件名
        youtube_url: metadata.youtube_url || null, // Save YouTube URL if present
        // Video-level metadata (optional)
        full_video_asr: null,
        full_video_asr_utterances: null,
        full_video_summary: null,
        user_profile: null,
      });

      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  // 获取所有视频
  async getAllVideos(): Promise<VideoMetadata[]> {
    const db = this.ensureDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_VIDEOS], "readonly");
      const store = transaction.objectStore(STORE_VIDEOS);
      const request = store.getAll();

      request.onsuccess = () => {
        const results = request.result as any[];
        // 从存储的数据重新创建 VideoMetadata，包括从 Blob 创建新的 blob URL
        const videos: VideoMetadata[] = results
          .filter((item) => {
            // 过滤掉没有文件数据的视频
            const fileBlob = item.file as Blob;
            if (!fileBlob) {
              console.warn(`[Storage] Video ${item.video_id} has no file blob, skipping`);
              return false;
            }
            // 记录文件大小，但不再过滤掉大小为0的视频（允许加载后重新下载）
            if (fileBlob.size === 0) {
              console.warn(`[Storage] Video ${item.video_id} has empty file (size: 0), but keeping for potential re-download`);
            }
            return true;
          })
          .map((item) => {
            const fileBlob = item.file as Blob;
          
            // 从 Blob 创建 File 对象
            const file = fileBlob instanceof File 
              ? fileBlob 
              : new File([fileBlob], item.fileName || item.name, { type: item.fileType || 'video/mp4' });
            
            // 只有文件大小 > 0 才创建 blob URL
            // 否则保留 youtube_url 供后续重新下载
            let url: string;
            if (fileBlob.size > 0) {
              url = URL.createObjectURL(file);
              console.log(`[Storage] Loaded video: ${item.video_id}, file size: ${(fileBlob.size / 1024 / 1024).toFixed(2)}MB, url: ${url.substring(0, 50)}...`);
            } else {
              // 空文件，使用占位 URL 或原 YouTube URL 供参考
              url = "";
              console.warn(`[Storage] Video ${item.video_id} has empty file, needs re-download`);
            }
            
            return {
              video_id: item.video_id,
              name: item.name,
              fps: item.fps,
              duration: item.duration,
              file,
              url,
              youtube_url: item.youtube_url || null,
            } as VideoMetadata;
          });
        
        resolve(videos);
      };
      request.onerror = () => reject(request.error);
    });
  }

  // 获取单个视频
  async getVideo(videoId: string): Promise<VideoMetadata | null> {
    const db = this.ensureDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_VIDEOS], "readonly");
      const store = transaction.objectStore(STORE_VIDEOS);
      const request = store.get(videoId);

      request.onsuccess = () => {
        const item = request.result;
        if (!item) {
          resolve(null);
          return;
        }
        
        const fileBlob = item.file as Blob;
        if (!fileBlob || fileBlob.size === 0) {
          // 没有有效文件数据
          console.warn(`[Storage] Video ${videoId} has no valid file data (size: ${fileBlob?.size || 0})`);
          resolve(null);
          return;
        }
        
        // 从 Blob 创建 File 对象
        const file = fileBlob instanceof File 
          ? fileBlob 
          : new File([fileBlob], item.fileName || item.name, { type: item.fileType || 'video/mp4' });
        
        // 创建新的 blob URL（只有有效文件才会到达这里）
        const url = URL.createObjectURL(file);
        
        resolve({
          video_id: item.video_id,
          name: item.name,
          fps: item.fps,
          duration: item.duration,
          file,
          url,
          youtube_url: item.youtube_url || null,
        });
      };
      request.onerror = () => reject(request.error);
    });
  }

  // 保存标注
  async saveAnnotation(annotation: AnnotationRecord): Promise<void> {
    const db = this.ensureDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_ANNOTATIONS], "readwrite");
      const store = transaction.objectStore(STORE_ANNOTATIONS);

      // 检查是否已存在相同 video_id 和 t_sec 的标注
      const index = store.index("video_id");
      const range = IDBKeyRange.only(annotation.video_id);
      const request = index.openCursor(range);

      let found = false;
      request.onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
        if (cursor) {
          const existing = cursor.value as AnnotationRecord & { id: number };
          if (Math.abs(existing.t_sec - annotation.t_sec) < 0.01) {
            // 更新现有标注
            const updateRequest = cursor.update({
              ...annotation,
              id: existing.id,
            });
            updateRequest.onsuccess = () => resolve();
            updateRequest.onerror = () => reject(updateRequest.error);
            found = true;
            return;
          }
          cursor.continue();
        } else {
          // 遍历完成，如果没找到则添加新标注
          if (!found) {
            const addRequest = store.add(annotation);
            addRequest.onsuccess = () => resolve();
            addRequest.onerror = () => reject(addRequest.error);
          }
        }
      };
      request.onerror = () => reject(request.error);
    });
  }

  // 获取视频的所有标注
  async getAnnotations(videoId: string): Promise<AnnotationRecord[]> {
    const db = this.ensureDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_ANNOTATIONS], "readonly");
      const store = transaction.objectStore(STORE_ANNOTATIONS);
      const index = store.index("video_id");
      const request = index.getAll(videoId);

      request.onsuccess = () => {
        const annotations = request.result as (AnnotationRecord & {
          id: number;
        })[];
        // 移除内部 id 字段
        const cleaned = annotations.map(({ id, ...rest }) => rest);
        // 按时间排序
        cleaned.sort((a, b) => a.t_sec - b.t_sec);
        resolve(cleaned);
      };
      request.onerror = () => reject(request.error);
    });
  }

  // 删除标注
  async deleteAnnotation(videoId: string, tSec: number): Promise<void> {
    const db = this.ensureDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_ANNOTATIONS], "readwrite");
      const store = transaction.objectStore(STORE_ANNOTATIONS);
      const index = store.index("video_id");
      const request = index.openCursor(IDBKeyRange.only(videoId));

      request.onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
        if (cursor) {
          const annotation = cursor.value as AnnotationRecord;
          if (Math.abs(annotation.t_sec - tSec) < 0.01) {
            cursor.delete();
            resolve();
            return;
          }
          cursor.continue();
        } else {
          resolve(); // 未找到，也算成功
        }
      };
      request.onerror = () => reject(request.error);
    });
  }

  // 更新标注的时间（通过原始时间找到并更新）
  async updateAnnotationTime(
    videoId: string,
    originalTime: number,
    newAnnotation: AnnotationRecord
  ): Promise<void> {
    const db = this.ensureDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_ANNOTATIONS], "readwrite");
      const store = transaction.objectStore(STORE_ANNOTATIONS);
      const index = store.index("video_id");
      
      // First, find the original annotation
      const findRequest = index.openCursor(IDBKeyRange.only(videoId));
      let originalId: number | null = null;
      let originalFound = false;
      
      findRequest.onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
        if (cursor) {
          const existing = cursor.value as AnnotationRecord & { id: number };
          if (Math.abs(existing.t_sec - originalTime) < 0.01) {
            originalId = existing.id;
            originalFound = true;
            
            // Now check if new time already has an annotation (different from original)
            const checkRequest = index.openCursor(IDBKeyRange.only(videoId));
            let newTimeHasAnnotation = false;
            
            checkRequest.onsuccess = (checkEvent) => {
              const checkCursor = (checkEvent.target as IDBRequest<IDBCursorWithValue>).result;
              if (checkCursor) {
                const checkExisting = checkCursor.value as AnnotationRecord & { id: number };
                // If new time has an annotation and it's different from original, delete it
                if (
                  Math.abs(checkExisting.t_sec - newAnnotation.t_sec) < 0.01 &&
                  checkExisting.id !== originalId
                ) {
                  newTimeHasAnnotation = true;
                  checkCursor.delete();
                }
                checkCursor.continue();
              } else {
                // Finished checking, now update the original annotation with new time
                if (originalId !== null) {
                  const updateRequest = store.put({
                    ...newAnnotation,
                    id: originalId, // Keep the same ID to update the original annotation
                  });
                  updateRequest.onsuccess = () => resolve();
                  updateRequest.onerror = () => reject(updateRequest.error);
                } else {
                  reject(new Error("Original annotation ID not found"));
                }
              }
            };
            checkRequest.onerror = () => reject(checkRequest.error);
            return; // Stop original cursor
          }
          cursor.continue();
        } else {
          // Original annotation not found
          if (!originalFound) {
            // Fall back to regular save
            const addRequest = store.add(newAnnotation);
            addRequest.onsuccess = () => resolve();
            addRequest.onerror = () => reject(addRequest.error);
          }
        }
      };
      findRequest.onerror = () => reject(findRequest.error);
    });
  }

  // 获取视频元数据（包括视频级别的字段）
  async getVideoMetadata(videoId: string): Promise<{
    full_video_asr?: string | null;
    full_video_asr_utterances?: Array<{
      text: string;
      start_time: number;
      end_time: number;
    }> | null;
    full_video_summary?: string | null;
    user_profile?: UserProfile | null;
    youtube_url?: string | null;
  }> {
    const db = this.ensureDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_VIDEOS], "readonly");
      const store = transaction.objectStore(STORE_VIDEOS);
      const request = store.get(videoId);

      request.onsuccess = () => {
        const item = request.result;
        if (!item) {
          resolve({
            full_video_asr: null,
            full_video_asr_utterances: null,
            full_video_summary: null,
            user_profile: null,
            youtube_url: null,
          });
          return;
        }
        resolve({
          full_video_asr: item.full_video_asr || null,
          full_video_asr_utterances: item.full_video_asr_utterances || null,
          full_video_summary: item.full_video_summary || null,
          user_profile: item.user_profile || null,
          youtube_url: item.youtube_url || null,
        });
      };
      request.onerror = () => reject(request.error);
    });
  }

  // 更新视频元数据（视频级别的字段）
  async updateVideoMetadata(
    videoId: string,
    metadata: {
      full_video_asr?: string | null;
      full_video_asr_utterances?: Array<{
        text: string;
        start_time: number;
        end_time: number;
      }> | null;
      full_video_summary?: string | null;
      user_profile?: UserProfile | null;
      youtube_url?: string | null;
    },
    // Optional: video basic info to create video entry if it doesn't exist
    videoInfo?: {
      name?: string;
      fps?: number;
      duration?: number;
    }
  ): Promise<void> {
    const db = this.ensureDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_VIDEOS], "readwrite");
      const store = transaction.objectStore(STORE_VIDEOS);
      const request = store.get(videoId);

      request.onsuccess = () => {
        const item = request.result;
        if (!item) {
          // Video doesn't exist - create a minimal entry if videoInfo is provided
          if (videoInfo) {
            const newVideo = {
              video_id: videoId,
              name: videoInfo.name || `Video ${videoId}`,
              fps: videoInfo.fps || 30,
              duration: videoInfo.duration || 0,
              file: new Blob(), // Empty blob for virtual videos
              fileType: 'video/mp4',
              fileName: videoInfo.name || `Video ${videoId}`,
              youtube_url: metadata.youtube_url || null,
              full_video_asr: metadata.full_video_asr || null,
              full_video_asr_utterances: metadata.full_video_asr_utterances || null,
              full_video_summary: metadata.full_video_summary || null,
              user_profile: metadata.user_profile || null,
            };
            const addRequest = store.add(newVideo);
            addRequest.onsuccess = () => resolve();
            addRequest.onerror = () => reject(addRequest.error);
          } else {
            reject(new Error(`Video ${videoId} not found`));
          }
          return;
        }

        // Update metadata fields
        const updatedItem = {
          ...item,
          full_video_asr: metadata.full_video_asr !== undefined ? metadata.full_video_asr : item.full_video_asr,
          full_video_asr_utterances: metadata.full_video_asr_utterances !== undefined ? metadata.full_video_asr_utterances : item.full_video_asr_utterances,
          full_video_summary: metadata.full_video_summary !== undefined ? metadata.full_video_summary : item.full_video_summary,
          user_profile: metadata.user_profile !== undefined ? metadata.user_profile : item.user_profile,
          youtube_url: metadata.youtube_url !== undefined ? metadata.youtube_url : item.youtube_url,
        };

        const updateRequest = store.put(updatedItem);
        updateRequest.onsuccess = () => resolve();
        updateRequest.onerror = () => reject(updateRequest.error);
      };
      request.onerror = () => reject(request.error);
    });
  }

  // 导出 JSON
  async exportAnnotations(videoId: string): Promise<ExportData | null> {
    const video = await this.getVideo(videoId);
    if (!video) {
      return null;
    }

    const annotations = await this.getAnnotations(videoId);
    const videoMetadata = await this.getVideoMetadata(videoId);

    // Sanitize annotations to remove deprecated fields
    const sanitizedAnnotations = annotations.map(annotation => {
      const { ai, human, ...rest } = annotation;
      // eslint-disable-next-line no-unused-vars
      const { overlay_detected: _, ...sanitizedAi } = ai as any;
      // eslint-disable-next-line no-unused-vars
      const { text_overlay_content: __, ...sanitizedHuman } = human as any;
      return {
        ...rest,
        ai: sanitizedAi,
        human: sanitizedHuman,
      };
    });

    return {
      schema: "video_annotation_v1",
      video: {
        video_id: video.video_id,
        name: video.name,
        fps: video.fps,
        youtube_url: videoMetadata.youtube_url || video.youtube_url || null,
      },
      annotations: sanitizedAnnotations,
      full_video_asr: videoMetadata.full_video_asr || null,
      full_video_asr_utterances: videoMetadata.full_video_asr_utterances || null, // 带时间戳的 ASR
      full_video_summary: videoMetadata.full_video_summary || null,
      user_profile: videoMetadata.user_profile || null,
    };
  }

  // 下载 JSON 文件
  downloadJSON(data: ExportData, filename: string): void {
    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || `annotations_${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // 删除视频的所有标注（不删除视频本身）
  async deleteAllAnnotations(videoId: string): Promise<void> {
    const db = this.ensureDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([STORE_ANNOTATIONS], "readwrite");
      const annotationStore = transaction.objectStore(STORE_ANNOTATIONS);
      const index = annotationStore.index("video_id");
      const range = IDBKeyRange.only(videoId);
      const cursorRequest = index.openCursor(range);

      cursorRequest.onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        } else {
          resolve();
        }
      };

      transaction.onerror = () => reject(transaction.error);
      cursorRequest.onerror = () => reject(cursorRequest.error);
    });
  }

  // 删除视频及其所有标注
  async deleteVideo(videoId: string): Promise<void> {
    const db = this.ensureDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(
        [STORE_VIDEOS, STORE_ANNOTATIONS],
        "readwrite"
      );

      // 删除视频
      const videoStore = transaction.objectStore(STORE_VIDEOS);
      const videoRequest = videoStore.delete(videoId);

      // 删除所有相关标注
      const annotationStore = transaction.objectStore(STORE_ANNOTATIONS);
      const index = annotationStore.index("video_id");
      const range = IDBKeyRange.only(videoId);
      const cursorRequest = index.openCursor(range);

      cursorRequest.onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };

      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      videoRequest.onerror = () => reject(videoRequest.error);
    });
  }
}

// 单例
export const storage = new AnnotationStorage();
