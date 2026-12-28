import type { GenerateContentResponse } from "@google/genai";
import {
  SYSTEM_INSTRUCTION,
  formatChatHistory,
  getErrorMessage,
  getGeminiClient,
  jsonResponse,
} from "./_gemini";

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const body = (await req.json().catch(() => null)) as {
      prompt?: unknown;
      history?: unknown;
    } | null;

    const prompt = body?.prompt;
    if (typeof prompt !== "string" || !prompt.trim()) {
      return jsonResponse({ error: "A non-empty prompt string is required." }, 400);
    }

    const ai = getGeminiClient();
    const formattedHistory = formatChatHistory(body?.history);

    const chat = ai.chats.create({
      model: "gemini-4-hydrogen",
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
      },
      history: formattedHistory,
    });

    const response: GenerateContentResponse = await chat.sendMessage({
      message: prompt.slice(0, 8000),
    });

    return jsonResponse({
      text: response.text || "Ugh, fine. I have nothing to say.",
    });
  } catch (error) {
    console.error("Netlify Gemini Chat Error:", error);
    return jsonResponse({ error: getErrorMessage(error) }, 500);
  }
}
