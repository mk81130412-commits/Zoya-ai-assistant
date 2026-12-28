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

    const streamResponse = await chat.sendMessageStream({
      message: prompt.slice(0, 8000),
    });

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        try {
          for await (const chunk of streamResponse) {
            const c = chunk as GenerateContentResponse;
            if (c.text) {
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify({ text: c.text })}\n\n`)
              );
            }
          }
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`));
        } catch (error) {
          console.error("Netlify Gemini Stream Error:", error);
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ error: getErrorMessage(error) })}\n\n`)
          );
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    console.error("Netlify Gemini Stream Init Error:", error);
    return jsonResponse({ error: getErrorMessage(error) }, 500);
  }
}
