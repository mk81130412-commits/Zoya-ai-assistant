let activeStreamController: AbortController | null = null;

export function resetZoyaSession() {
  if (activeStreamController) {
    activeStreamController.abort();
    activeStreamController = null;
  }
}

export async function getZoyaResponse(
  prompt: string,
  history: { sender: "user" | "zoya"; text: string }[] = [],
  onChunk?: (accumulatedText: string) => void
): Promise<string> {
  if (activeStreamController) {
    activeStreamController.abort();
  }
  const controller = new AbortController();
  activeStreamController = controller;

  const response = await fetch("/api/gemini/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, history }),
    signal: controller.signal,
  });

  if (!response.ok) {
    let errorMessage = `Request failed (${response.status})`;
    try {
      const errJson = await response.json();
      if (errJson?.error) errorMessage = errJson.error;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(errorMessage);
  }

  if (!response.body) {
    throw new Error("Streaming response body unavailable.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split("\n\n");
      buffer = events.pop() ?? "";

      for (const event of events) {
        for (const line of event.split("\n")) {
          if (!line.startsWith("data: ")) continue;
          const payloadStr = line.slice(6).trim();
          if (!payloadStr) continue;

          const payload = JSON.parse(payloadStr);
          if (payload.error) {
            throw new Error(payload.error);
          }
          if (typeof payload.text === "string" && payload.text.length > 0) {
            fullText += payload.text;
            onChunk?.(fullText);
          }
        }
      }
    }
  } finally {
    if (activeStreamController === controller) {
      activeStreamController = null;
    }
  }

  return fullText || "Ugh, fine. I have nothing to say.";
}

export async function getZoyaAudio(text: string, voiceName?: string): Promise<string | null> {
  try {
    const response = await fetch("/api/gemini/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voiceName }),
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      console.error("TTS Error:", errData?.error || response.statusText);
      return null;
    }

    const data = await response.json();
    return data?.audio || null;
  } catch (error) {
    console.error("TTS Error:", error);
    return null;
  }
}
