import {
  getAudioClient,
  getErrorMessage,
  jsonResponse,
  resolveVoiceName,
} from "./_gemini";

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const body = (await req.json().catch(() => null)) as {
      text?: unknown;
      voiceName?: unknown;
    } | null;

    const text = body?.text;
    if (typeof text !== "string" || !text.trim()) {
      return jsonResponse({ error: "A non-empty text string is required." }, 400);
    }

    const audioAi = getAudioClient();
    const resolvedVoice = resolveVoiceName(body?.voiceName);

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
      return jsonResponse({ error: "No audio data returned by TTS model." }, 502);
    }

    return jsonResponse({ audio: base64Audio, mimeType });
  } catch (error) {
    console.error("Netlify Gemini TTS Error:", error);
    return jsonResponse({ error: getErrorMessage(error) }, 500);
  }
}
