import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { 
  SFX_EMOTIONS, 
  TRANSITION_TYPES, 
  PAN_ZOOM_TYPES,
  BROLL_POSITION_TYPES,
  UserNextAction,
} from "@/lib/types";
import { AI_CONFIG } from "@/lib/config";
import { logLLMResponse } from "@/lib/logger";

function normalizeToType<T extends string>(value: string | null | undefined, validTypes: readonly T[]): T | null {
  if (!value) return null;
  const normalized = value.toLowerCase().trim();
  const match = validTypes.find(t => t.toLowerCase() === normalized);
  return match || null;
}

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({ apiKey });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { 
      video_id, 
      t_sec, 
      frame_image_base64, 
      compare_frame_image_base64,
      compare_time,
      full_video_summary,
      suggested_action,
      description,
      confidence 
    } = body;

    if (!video_id || t_sec === undefined) {
      return NextResponse.json(
        { error: "Missing required fields: video_id, t_sec" },
        { status: 400 }
      );
    }

    const client = getGeminiClient();

    if (!client) {
      return NextResponse.json({
        frame_desc_current: `[Mock] Action context at ${t_sec}s for ${suggested_action || 'editing'}`,
        context: "",
        voiceover_asr: `[Mock] Speech content at ${t_sec}s`,
        sfx_emotion: {
          value: "Cheers",
          otherText: null,
        },
        transition_type: suggested_action === "ADD_TRANSITION" ? "Fade" : null,
        broll_keywords: suggested_action === "ADD_BROLL" ? "scene, context, visual" : null,
        broll_position_type: suggested_action === "ADD_BROLL" ? "cutaway" : null,
        overlay_content: suggested_action === "OVERLAY" ? "Sample text overlay" : null,
        pan_zoom_type: suggested_action === "PAN_ZOOM" ? "Zoom in" : null,
      });
    }

    const compareTimeValue = compare_time !== undefined ? compare_time : Math.max(0, t_sec - 1);
    
    const actionContext = suggested_action 
      ? `The video analysis suggests this point needs: ${suggested_action}${description ? ` - "${description}"` : ''}${confidence ? ` (confidence: ${confidence})` : ''}.`
      : 'Determine the best editing action for this point.';

    const actionSpecificPrompt = buildActionSpecificPrompt(suggested_action);

    const frameComparisonPrompt = compare_frame_image_base64
      ? `\nFRAME COMPARISON ANALYSIS: Compare the comparison frame (from ${compareTimeValue.toFixed(2)}s) with the current frame (at ${t_sec}s) to understand what changed:
- Scene/location changes: Different backgrounds, settings, or environments indicate a cut or transition point
- Subject changes: New people, objects, or focus shifts suggest B-roll or overlay opportunities  
- Camera movement: Zoom, pan, or angle changes help determine pan/zoom actions
- Lighting/mood shifts: Changes in atmosphere inform transition style or emotional context
- Content progression: What's new in frame helps determine what text overlay or B-roll would add value
Use these differences to inform your editing recommendation.`
      : '';

    const prompt = `You are analyzing a video frame at timestamp ${t_sec} seconds to help determine editing actions.

${full_video_summary ? `Video Context: "${full_video_summary}"` : ""}

${actionContext}

Your task is to analyze the visual content and provide information that helps with the suggested editing action.

IMPORTANT - All descriptions should focus on information relevant to the editing action:
- "frame_desc_current": Describe visual elements that are relevant to the suggested action (${suggested_action || 'editing'}). Focus on composition, subjects, movement, and elements that inform the editing decision.${compare_frame_image_base64 ? ' Include what changed from the comparison frame.' : ''}
- "voiceover_asr": Any speech or narration that relates to timing the action or understanding the content.

${actionSpecificPrompt}
${frameComparisonPrompt}

Please provide a JSON response. For each action-specific field, provide a value if appropriate for this frame, or null if not applicable:
{
  "frame_desc_current": "Visual elements relevant to editing${compare_frame_image_base64 ? ', including changes from comparison frame' : ''}",
  "voiceover_asr": "Relevant speech or narration content",
  "sfx_emotion": {
    "value": "one of: ${SFX_EMOTIONS.join(", ")}",
    "otherText": null
  },
  "transition_type": "one of: ${TRANSITION_TYPES.join(', ')} OR null if no transition needed",
  "broll_keywords": "comma-separated keywords for B-roll footage search OR null if no B-roll needed",
  "broll_position_type": "one of: ${BROLL_POSITION_TYPES.join(', ')} OR null",
  "overlay_content": "suggested text for overlay OR null if no overlay needed",
  "pan_zoom_type": "one of: ${PAN_ZOOM_TYPES.join(', ')} OR null if no pan/zoom needed"
}`;

    if (frame_image_base64 || compare_frame_image_base64) {
      const parts: any[] = [];

      if (compare_frame_image_base64) {
        const compareImagePart = {
          inlineData: {
            data: compare_frame_image_base64.replace(/^data:image\/\w+;base64,/, ""),
            mimeType: "image/jpeg",
          },
        };
        parts.push(`Comparison frame from ${compareTimeValue.toFixed(2)}s. Compare this with the current frame to understand what changed - scene, subjects, camera angle, lighting, or content.`);
        parts.push(compareImagePart);
      }

      if (frame_image_base64) {
        const currentImagePart = {
          inlineData: {
            data: frame_image_base64.replace(/^data:image\/\w+;base64,/, ""),
            mimeType: "image/jpeg",
          },
        };
        parts.push(`Current frame at ${t_sec}s.${compare_frame_image_base64 ? ' Compare with the comparison frame to identify changes that inform the editing decision.' : ` Analyze this for the ${suggested_action || 'editing'} action.`}`);
        parts.push(currentImagePart);
      }

      parts.push(prompt);

      const response = await client.models.generateContent({
        model: AI_CONFIG.gemini.frameAnalysis,
        contents: parts,
      });
      const text = response.text;

      console.log("=== AI Fill Form Response ===");
      console.log(`Timestamp: ${t_sec}s, Compare: ${compareTimeValue}s, Action: ${suggested_action}`);
      console.log("Raw response:", text);
      console.log("=============================");

      if (!text) {
        throw new Error("No text response from Gemini API");
      }

      try {
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          
          logLLMResponse({
            endpoint: "/api/gemini/analyze",
            timestamp: t_sec,
            action: suggested_action,
            compareTime: compareTimeValue,
            request: {
              video_id,
              t_sec,
              frame_image_base64: !!frame_image_base64,
              compare_frame_image_base64: !!compare_frame_image_base64,
              suggested_action,
            },
            response: text,
            parsed,
          });
          
          const sfxEmotion = parsed.sfx_emotion || { value: "", otherText: null };
          if (sfxEmotion.value) {
            const normalizedEmotion = normalizeToType(sfxEmotion.value, SFX_EMOTIONS);
            sfxEmotion.value = normalizedEmotion || "";
          }
          
          return NextResponse.json({
            frame_desc_current: parsed.frame_desc_current || "",
            context: "",
            voiceover_asr: parsed.voiceover_asr || "",
            sfx_emotion: sfxEmotion,
            transition_type: normalizeToType(parsed.transition_type, TRANSITION_TYPES),
            broll_keywords: parsed.broll_keywords || null,
            broll_position_type: normalizeToType(parsed.broll_position_type, BROLL_POSITION_TYPES),
            overlay_content: parsed.overlay_content || null,
            pan_zoom_type: normalizeToType(parsed.pan_zoom_type, PAN_ZOOM_TYPES),
          });
        }
      } catch (e) {
        console.error("Failed to parse JSON from Gemini response:", e);
      }

      return NextResponse.json({
        frame_desc_current: text.substring(0, 200) || "Description unavailable",
        context: "",
        voiceover_asr: "",
        sfx_emotion: { value: "", otherText: null },
        transition_type: null,
        broll_keywords: null,
        broll_position_type: null,
        overlay_content: null,
        pan_zoom_type: null,
      });
    }

    const response = await client.models.generateContent({
      model: AI_CONFIG.gemini.frameAnalysis,
      contents: prompt,
    });
    const text = response.text;

    console.log("=== AI Fill Form Response (text-only) ===");
    console.log(`Timestamp: ${t_sec}s, Action: ${suggested_action}`);
    console.log("Raw response:", text);
    console.log("==========================================");

    if (!text) {
      throw new Error("No text response from Gemini API");
    }

    try {
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        
        logLLMResponse({
          endpoint: "/api/gemini/analyze",
          timestamp: t_sec,
          action: suggested_action,
          request: {
            video_id,
            t_sec,
            frame_image_base64: !!frame_image_base64,
            compare_frame_image_base64: false,
            suggested_action,
          },
          response: text,
          parsed,
        });
        
        const sfxEmotion = parsed.sfx_emotion || { value: "", otherText: null };
        if (sfxEmotion.value) {
          const normalizedEmotion = normalizeToType(sfxEmotion.value, SFX_EMOTIONS);
          sfxEmotion.value = normalizedEmotion || "";
        }
        
        return NextResponse.json({
          frame_desc_current: parsed.frame_desc_current || "",
          context: "",
          voiceover_asr: parsed.voiceover_asr || "",
          sfx_emotion: sfxEmotion,
          transition_type: normalizeToType(parsed.transition_type, TRANSITION_TYPES),
          broll_keywords: parsed.broll_keywords || null,
          broll_position_type: normalizeToType(parsed.broll_position_type, BROLL_POSITION_TYPES),
          overlay_content: parsed.overlay_content || null,
          pan_zoom_type: normalizeToType(parsed.pan_zoom_type, PAN_ZOOM_TYPES),
        });
      }
    } catch (e) {
      console.error("Failed to parse JSON from Gemini response:", e);
    }

    return NextResponse.json({
      frame_desc_current: `Frame at ${t_sec}s`,
      context: "",
      voiceover_asr: "",
      sfx_emotion: { value: "", otherText: null },
      transition_type: null,
      broll_keywords: null,
      broll_position_type: null,
      overlay_content: null,
      pan_zoom_type: null,
    });
  } catch (error) {
    console.error("Gemini API error:", error);
    return NextResponse.json(
      {
        error: "Failed to analyze video frame",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}

function buildActionSpecificPrompt(action: UserNextAction | undefined): string {
  switch (action) {
    case "ADD_TRANSITION":
      return `For TRANSITION: Analyze the visual content to determine the best transition type.
Consider: Is there a scene change? What's the pacing? What mood should the transition convey?
Choose from: ${TRANSITION_TYPES.join(", ")}`;
    
    case "ADD_BROLL":
      return `For B-ROLL: Identify what supplementary footage would enhance this moment.
Provide specific, searchable keywords for stock footage.
Suggest positioning: ${BROLL_POSITION_TYPES.join(", ")}`;
    
    case "OVERLAY":
      return `For OVERLAY: Determine what text would add value at this moment.
Consider: Is someone being introduced? Is there a key concept? A location change?
Provide concise, impactful text content.`;
    
    case "PAN_ZOOM":
      return `For PAN & ZOOM: Analyze the static shot to determine the best camera movement.
Consider: What should be emphasized? What's the focal point?
Choose from: ${PAN_ZOOM_TYPES.join(", ")}`;
    
    default:
      return `Analyze the frame and determine what editing action would be most beneficial.`;
  }
}
