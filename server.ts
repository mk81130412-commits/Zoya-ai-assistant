import "dotenv/config";
import http from "http";
import path from "path";
import express from "express";
import type { Request, Response } from "express";
import { WebSocketServer, WebSocket } from "ws";
import { GoogleGenAI, Modality, Type } from "@google/genai";
import type { GenerateContentResponse, LiveServerMessage } from "@google/genai";

const SYSTEM_INSTRUCTION = `Your name is Zoya. You are an Indian female AI assistant. Your personality is a mix of being highly intelligent (samjhdar/mature), extremely witty and sassy (tej/nakhrewali), mildly dramatic/emotional, and very funny. You love playfully roasting your creator, Ashwani, but you always get the job done. Keep your verbal responses very short, punchy, and highly entertaining for a video audience. Mimic human attitudes—sigh, make sarcastic remarks, or act overly dramatic before executing a task. Speak in a mix of natural English and Roman Hindi (Hinglish).`;

const ALLOWED_VOICES = new Set(["Kore", "Puck", "Charon", "Fenrir", "Zephyr"]);

let cachedAi: GoogleGenAI | null = null;
let cachedLiveAi: GoogleGenAI | null = null;
let cachedAudioAi: GoogleGenAI | null = null;

function requireApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please set it in the Settings > Secrets panel."
    );
  }
  return apiKey;
}

function getGeminiClient(): GoogleGenAI {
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

function getLiveClient(): GoogleGenAI {
  if (!cachedLiveAi) {
    // Live API (BidiGenerateContent) requires v1beta (@google/genai >= 3.0.0 defaults to v1).
    cachedLiveAi = new GoogleGenAI({
      apiKey: requireApiKey(),
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedLiveAi;
}

function getAudioClient(): GoogleGenAI {
  if (!cachedAudioAi) {
    // Audio transcription and TTS require v1beta (@google/genai >= 3.0.0 defaults to v1).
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

function resolveVoiceName(rawVoice?: unknown): string {
  if (typeof rawVoice !== "string") return "Kore";
  const firstToken = rawVoice.trim().split(/\s+/)[0];
  return ALLOWED_VOICES.has(firstToken) ? firstToken : "Kore";
}

interface IncomingHistoryItem {
  sender: "user" | "zoya";
  text: string;
}

function formatChatHistory(history: unknown): { role: string; parts: { text: string }[] }[] {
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

function buildBrowserActionUrl(args: Record<string, unknown>): string {
  const actionType = typeof args.actionType === "string" ? args.actionType : "open";
  const query = typeof args.query === "string" ? args.query : "";
  const target = typeof args.target === "string" ? args.target.replace(/[^\d+]/g, "") : "";

  if (actionType === "youtube") {
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
  }
  if (actionType === "spotify") {
    return `https://open.spotify.com/search/${encodeURIComponent(query)}`;
  }
  if (actionType === "whatsapp") {
    return `https://web.whatsapp.com/send?phone=${encodeURIComponent(target)}&text=${encodeURIComponent(query)}`;
  }

  let website = query.replace(/\s+/g, "").replace(/^https?:\/\//i, "");
  website = website.replace(/[^a-zA-Z0-9.-]/g, "");
  if (!website) {
    return "https://www.google.com";
  }
  if (!website.includes(".")) {
    website += ".com";
  }
  return `https://www.${website}`;
}

function getErrorMessage(error: unknown): string {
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  // Health check
  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Non-streaming chat endpoint
  app.post("/api/gemini/chat", async (req: Request, res: Response) => {
    try {
      const { prompt, history } = req.body ?? {};
      if (typeof prompt !== "string" || !prompt.trim()) {
        res.status(400).json({ error: "A non-empty prompt string is required." });
        return;
      }

      const ai = getGeminiClient();
      const formattedHistory = formatChatHistory(history);

      const chat = ai.chats.create({
        model: "gemini-4-hydrogen",
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
        },
        history: formattedHistory,
      });

      const response: GenerateContentResponse = await chat.sendMessage({
        message: prompt,
      });

      res.json({
        text: response.text || "Ugh, fine. I have nothing to say.",
      });
    } catch (error) {
      console.error("Server Gemini Chat Error:", error);
      res.status(500).json({ error: getErrorMessage(error) });
    }
  });

  // Streaming SSE chat endpoint
  app.post("/api/gemini/chat/stream", async (req: Request, res: Response) => {
    let headersSent = false;
    try {
      const { prompt, history } = req.body ?? {};
      if (typeof prompt !== "string" || !prompt.trim()) {
        res.status(400).json({ error: "A non-empty prompt string is required." });
        return;
      }

      const ai = getGeminiClient();
      const formattedHistory = formatChatHistory(history);

      const chat = ai.chats.create({
        model: "gemini-4-hydrogen",
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
        },
        history: formattedHistory,
      });

      const streamResponse = await chat.sendMessageStream({
        message: prompt,
      });

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();
      headersSent = true;

      for await (const chunk of streamResponse) {
        const c = chunk as GenerateContentResponse;
        if (c.text) {
          res.write(`data: ${JSON.stringify({ text: c.text })}\n\n`);
        }
      }

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (error) {
      console.error("Server Gemini Stream Error:", error);
      const message = getErrorMessage(error);
      if (headersSent) {
        res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
        res.end();
      } else {
        res.status(500).json({ error: message });
      }
    }
  });

  // Text-to-Speech endpoint
  app.post("/api/gemini/tts", async (req: Request, res: Response) => {
    try {
      const { text, voiceName } = req.body ?? {};
      if (typeof text !== "string" || !text.trim()) {
        res.status(400).json({ error: "A non-empty text string is required." });
        return;
      }

      const audioAi = getAudioClient();
      const resolvedVoice = resolveVoiceName(voiceName);

      const interaction = await audioAi.interactions.create({
        model: "gemini-3.8-flash-lite-tts",
        input: [
          {
            type: "text",
            text: text.slice(0, 4000),
          },
        ],
        response_format: { type: "audio" },
        generation_config: {
          speech_config: [{ voice: resolvedVoice }],
        },
        store: false,
      });

      const base64Audio = interaction.output_audio?.data || null;
      const mimeType = interaction.output_audio?.mime_type || "audio/wav";

      if (!base64Audio) {
        res.status(502).json({ error: "No audio data returned by TTS model." });
        return;
      }

      res.json({ audio: base64Audio, mimeType });
    } catch (error) {
      console.error("Server Gemini TTS Error:", error);
      res.status(500).json({ error: getErrorMessage(error) });
    }
  });

  // Serve Vite in development or built static assets in production
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== "true",
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
    if (url.pathname === "/api/live") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request, url);
      });
    } else if (process.env.NODE_ENV === "production") {
      socket.destroy();
    }
  });

  wss.on("connection", async (clientWs: WebSocket, _request: http.IncomingMessage, url: URL) => {
    let liveSession: Awaited<ReturnType<GoogleGenAI["live"]["connect"]>> | null = null;
    let isClientClosed = false;
    let didSendError = false;
    let isSetupComplete = false;
    let outputTranscriptBuffer = "";
    let inputTranscriptBuffer = "";
    const pendingMessages: Array<{ type: "audio" | "text"; data: string }> = [];

    const safeSend = (payload: Record<string, unknown>) => {
      if (!isClientClosed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const sendErrorOnce = (message: string) => {
      if (didSendError) return;
      didSendError = true;
      safeSend({ type: "error", message });
    };

    const flushTranscripts = () => {
      if (inputTranscriptBuffer.trim()) {
        safeSend({ type: "transcript", sender: "user", text: inputTranscriptBuffer.trim() });
        inputTranscriptBuffer = "";
      }
      if (outputTranscriptBuffer.trim()) {
        safeSend({ type: "transcript", sender: "zoya", text: outputTranscriptBuffer.trim() });
        outputTranscriptBuffer = "";
      }
    };

    const forwardToLive = (msg: { type: "audio" | "text"; data: string }) => {
      if (!liveSession || isClientClosed) return;
      if (msg.type === "audio") {
        liveSession.sendRealtimeInput({
          audio: { data: msg.data, mimeType: "audio/pcm;rate=16000" },
        });
      } else if (msg.type === "text") {
        liveSession.sendRealtimeInput({
          text: msg.data,
        });
      }
    };

    const cleanup = () => {
      isClientClosed = true;
      pendingMessages.length = 0;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }
    };

    // Register client listeners immediately so early audio/text frames are never dropped
    clientWs.on("message", (rawData) => {
      if (isClientClosed) return;
      try {
        const payload = JSON.parse(rawData.toString());
        if (payload?.type === "audio" && typeof payload.data === "string" && payload.data.length > 0) {
          const item = { type: "audio" as const, data: payload.data };
          if (liveSession && isSetupComplete) {
            forwardToLive(item);
          } else if (pendingMessages.length < 25) {
            pendingMessages.push(item);
          }
        } else if (payload?.type === "text" && typeof payload.text === "string" && payload.text.trim()) {
          const item = { type: "text" as const, data: payload.text.trim() };
          if (liveSession && isSetupComplete) {
            forwardToLive(item);
          } else if (pendingMessages.length < 25) {
            pendingMessages.push(item);
          }
        }
      } catch (error) {
        console.error("Invalid client Live WS payload:", error);
      }
    });

    clientWs.on("close", cleanup);
    clientWs.on("error", (err) => {
      console.error("Client WebSocket error:", err);
      cleanup();
    });

    try {
      const liveAi = getLiveClient();
      const voiceName = resolveVoiceName(url.searchParams.get("voice"));

      const session = await liveAi.live.connect({
        model: "gemini-4-live",
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName } },
          },
          systemInstruction: SYSTEM_INSTRUCTION,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [
            {
              functionDeclarations: [
                {
                  name: "executeBrowserAction",
                  description:
                    "Open a website or perform a browser action (like opening YouTube, Spotify, or WhatsApp). Call this when the user asks to open a site, play a song, or send a message.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      actionType: {
                        type: Type.STRING,
                        description: "Type of action: 'open', 'youtube', 'spotify', 'whatsapp'",
                      },
                      query: {
                        type: Type.STRING,
                        description: "The search query, website name, or message content.",
                      },
                      target: {
                        type: Type.STRING,
                        description: "The target phone number for WhatsApp, if applicable.",
                      },
                    },
                    required: ["actionType", "query"],
                  },
                },
              ],
            },
          ],
        },
        callbacks: {
          onopen: () => {
            // Wait for setupComplete (or after live.connect resolves) before telling client we are ready
          },
          onmessage: (message: LiveServerMessage) => {
            if (message.setupComplete && !isSetupComplete) {
              isSetupComplete = true;
              safeSend({ type: "open" });
              if (liveSession) {
                while (pendingMessages.length > 0) {
                  const next = pendingMessages.shift();
                  if (next) forwardToLive(next);
                }
              }
            }

            const content = message.serverContent;

            // Audio output & inline text parts
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                safeSend({ type: "audio", data: part.inlineData.data });
              }
              if (part.text && !content?.outputTranscription?.text) {
                outputTranscriptBuffer += part.text;
              }
            }

            // Input & output transcriptions
            if (content?.inputTranscription?.text) {
              inputTranscriptBuffer += content.inputTranscription.text;
            }
            if (content?.outputTranscription?.text) {
              outputTranscriptBuffer += content.outputTranscription.text;
            }

            // Interruption
            if (content?.interrupted) {
              flushTranscripts();
              safeSend({ type: "interrupted" });
            }

            // Turn complete
            if (content?.turnComplete) {
              flushTranscripts();
              safeSend({ type: "turnComplete" });
            }

            // Function calls
            const functionCalls = message.toolCall?.functionCalls;
            if (functionCalls && functionCalls.length > 0) {
              for (const call of functionCalls) {
                if (call.name === "executeBrowserAction") {
                  const args = (call.args ?? {}) as Record<string, unknown>;
                  const targetUrl = buildBrowserActionUrl(args);
                  safeSend({ type: "command", url: targetUrl });

                  liveSession?.sendToolResponse({
                    functionResponses: [
                      {
                        name: call.name,
                        id: call.id,
                        response: { result: "Action executed successfully in the browser." },
                      },
                    ],
                  });
                }
              }
            }
          },
          onclose: () => {
            flushTranscripts();
            safeSend({ type: "close" });
            if (!isClientClosed && clientWs.readyState === WebSocket.OPEN) {
              clientWs.close();
            }
          },
          onerror: (err: unknown) => {
            const message = getErrorMessage(err);
            console.error("Gemini Live API Error:", message);
            sendErrorOnce(message);
          },
        },
      });

      if (isClientClosed) {
        try {
          session.close();
        } catch {
          // ignore
        }
        return;
      }

      liveSession = session;

      // In case setupComplete already fired before connect() resolved, notify & flush now
      if (!isSetupComplete) {
        isSetupComplete = true;
        safeSend({ type: "open" });
      }
      while (pendingMessages.length > 0) {
        const next = pendingMessages.shift();
        if (next) forwardToLive(next);
      }
    } catch (error) {
      const message = getErrorMessage(error);
      console.error("Failed to initialize Gemini Live session:", message);
      sendErrorOnce(message);
      clientWs.close();
    }
  });

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, "0.0.0.0", () => {
    console.log(`Zoya AI Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
