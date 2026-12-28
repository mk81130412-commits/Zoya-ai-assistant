import { GoogleGenAI } from "@google/genai";

export const SYSTEM_INSTRUCTION = `Your name is Zoya. You are an Indian female AI assistant. Your personality is a mix of being highly intelligent (samjhdar/mature), extremely witty and sassy (tej/nakhrewali), mildly dramatic/emotional, and very funny. You love playfully roasting your creator, Ashwani, but you always get the job done. Keep your verbal responses very short, punchy, and highly entertaining for a video audience. Mimic human attitudes—sigh, make sarcastic remarks, or act overly dramatic before executing a task. Speak in a mix of natural English and Roman Hindi (Hinglish).`;

const ALLOWED_VOICES = new Set(["Kore", "Puck", "Charon", "Fenrir", "Zephyr"]);

let cachedAi: GoogleGenAI | null = null;
let cachedAudioAi: GoogleGenAI | null = null;

function requireApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please add it in Netlify Site configuration > Environment variables."
    );
  }
  return apiKey;
}

export function getGeminiClient(): GoogleGenAI {
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey: requireApiKey(),
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedAi;
}

export function getAudioClient(): GoogleGenAI {
  if (!cachedAudioAi) {
    cachedAudioAi = new GoogleGenAI({
      apiKey: requireApiKey(),
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedAudioAi;
}

export function resolveVoiceName(rawVoice?: unknown): string {
  if (typeof rawVoice !== "string") return "Kore";
  const firstToken = rawVoice.trim().split(/\s+/)[0];
  return ALLOWED_VOICES.has(firstToken) ? firstToken : "Kore";
}

interface IncomingHistoryItem {
  sender: "user" | "zoya";
  text: string;
}

export function formatChatHistory(
  history: unknown
): { role: string; parts: { text: string }[] }[] {
  if (!Array.isArray(history)) return [];

  const recentHistory = history
    .filter(
      (item): item is IncomingHistoryItem =>
        Boolean(item) &&
        typeof item === "object" &&
        (item.sender === "user" || item.sender === "zoya") &&
        typeof item.text === "string" &&
        item.text.trim().length > 0
    )
    .slice(-20);

  const formattedHistory: { role: string; parts: { text: string }[] }[] = [];
  let currentRole = "";
  let currentText = "";

  for (const msg of recentHistory) {
    const role = msg.sender === "user" ? "user" : "model";
    if (role === currentRole) {
      currentText += "\n" + msg.text;
    } else {
      if (currentRole !== "") {
        formattedHistory.push({ role: currentRole, parts: [{ text: currentText }] });
      }
      currentRole = role;
      currentText = msg.text;
    }
  }

  if (currentRole !== "") {
    formattedHistory.push({ role: currentRole, parts: [{ text: currentText }] });
  }

  if (formattedHistory.length > 0 && formattedHistory[0].role !== "user") {
    formattedHistory.shift();
  }

  return formattedHistory;
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object") {
    const record = error as { message?: unknown; error?: unknown };
    if (typeof record.message === "string" && record.message) return record.message;
    if (record.error instanceof Error && record.error.message) return record.error.message;
    if (record.error && typeof record.error === "object") {
      const inner = record.error as { message?: unknown };
      if (typeof inner.message === "string" && inner.message) return inner.message;
    }
  }
  return "Unknown Gemini API error";
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}
