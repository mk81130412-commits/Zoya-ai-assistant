const TARGET_INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;

function downsampleBuffer(
  buffer: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number
): Float32Array {
  if (inputSampleRate === targetSampleRate) {
    return buffer;
  }
  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.max(1, Math.round(buffer.length / ratio));
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(
      buffer.length,
      Math.round((offsetResult + 1) * ratio)
    );
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function float32ToBase64Pcm16(samples: Float32Array): string {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  let binary = "";
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export class LiveSessionManager {
  private ws: WebSocket | null = null;
  private audioContext: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private silentGain: GainNode | null = null;
  private isLiveReady: boolean = false;
  private isStopped: boolean = false;

  // Audio playback state
  private playbackContext: AudioContext | null = null;
  private nextPlayTime: number = 0;
  private isPlaying: boolean = false;
  public isMuted: boolean = false;
  public voiceName: string = "Kore";

  public onStateChange: (state: "idle" | "listening" | "processing" | "speaking") => void = () => {};
  public onMessage: (sender: "user" | "zoya", text: string) => void = () => {};
  public onCommand: (url: string) => void = () => {};
  public onError: (message: string) => void = () => {};
  public onClose: () => void = () => {};

  async start() {
    this.isStopped = false;
    this.isLiveReady = false;
    this.onStateChange("processing");

    // 1. Acquire microphone first so permission errors throw cleanly to the caller
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    this.audioContext = new AudioContextClass({ sampleRate: TARGET_INPUT_SAMPLE_RATE });
    this.playbackContext = new AudioContextClass({ sampleRate: OUTPUT_SAMPLE_RATE });

    if (this.audioContext.state === "suspended") {
      await this.audioContext.resume();
    }
    if (this.playbackContext.state === "suspended") {
      await this.playbackContext.resume();
    }
    this.nextPlayTime = this.playbackContext.currentTime;

    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    if (this.isStopped) {
      this.stop();
      return;
    }

    // 2. Connect WebSocket to server-side Live API proxy
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/api/live?voice=${encodeURIComponent(this.voiceName)}`;

    this.ws = new WebSocket(wsUrl);

    this.ws.onopen = () => {
      // Wait for server {"type":"open"} (after Gemini Live setupComplete) before sending audio
      this.setupMicStreaming();
    };

    this.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "open") {
          this.isLiveReady = true;
          this.onStateChange("listening");
        } else if (msg.type === "audio" && typeof msg.data === "string") {
          this.onStateChange("speaking");
          this.playAudioChunk(msg.data);
        } else if (msg.type === "interrupted") {
          this.stopPlayback();
          this.onStateChange("listening");
        } else if (msg.type === "transcript" && typeof msg.text === "string" && msg.text.trim()) {
          const sender = msg.sender === "user" ? "user" : "zoya";
          this.onMessage(sender, msg.text);
        } else if (msg.type === "command" && typeof msg.url === "string") {
          this.onCommand(msg.url);
        } else if (msg.type === "error") {
          const errorMsg = typeof msg.message === "string" ? msg.message : "Live API connection error.";
          console.error("Live API Error:", errorMsg);
          this.onError(errorMsg);
          this.stop();
        } else if (msg.type === "close") {
          this.stop();
        }
      } catch (err) {
        console.error("Failed to parse Live WebSocket message:", err);
      }
    };

    this.ws.onerror = (err) => {
      console.error("Live WebSocket Error:", err);
      this.onError("WebSocket connection error while connecting to Live API.");
      this.stop();
    };

    this.ws.onclose = () => {
      if (this.ws) {
        this.stop();
      }
    };
  }

  private setupMicStreaming() {
    if (!this.audioContext || !this.mediaStream || this.processor) return;

    this.source = this.audioContext.createMediaStreamSource(this.mediaStream);
    this.processor = this.audioContext.createScriptProcessor(4096, 1, 1);

    // Mute monitor output so raw mic audio never echoes back through the speakers
    this.silentGain = this.audioContext.createGain();
    this.silentGain.gain.value = 0;

    const inputSampleRate = this.audioContext.sampleRate;

    this.processor.onaudioprocess = (e) => {
      if (
        !this.isLiveReady ||
        !this.ws ||
        this.ws.readyState !== WebSocket.OPEN
      ) {
        return;
      }

      const rawInput = e.inputBuffer.getChannelData(0);
      const resampled = downsampleBuffer(
        rawInput,
        inputSampleRate,
        TARGET_INPUT_SAMPLE_RATE
      );
      const base64Data = float32ToBase64Pcm16(resampled);

      this.ws.send(JSON.stringify({ type: "audio", data: base64Data }));
    };

    this.source.connect(this.processor);
    this.processor.connect(this.silentGain);
    this.silentGain.connect(this.audioContext.destination);
  }

  private playAudioChunk(base64Data: string) {
    if (!this.playbackContext || this.isMuted) return;

    try {
      if (this.playbackContext.state === "suspended") {
        this.playbackContext.resume().catch(() => {});
      }

      const binaryString = atob(base64Data);
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      const sampleCount = Math.floor(bytes.byteLength / 2);
      if (sampleCount === 0) return;

      const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
      const audioBuffer = this.playbackContext.createBuffer(1, sampleCount, OUTPUT_SAMPLE_RATE);
      const channelData = audioBuffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        channelData[i] = view.getInt16(i * 2, true) / 32768.0;
      }

      const source = this.playbackContext.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.playbackContext.destination);

      const currentTime = this.playbackContext.currentTime;
      if (this.nextPlayTime < currentTime) {
        this.nextPlayTime = currentTime;
      }

      source.start(this.nextPlayTime);
      this.nextPlayTime += audioBuffer.duration;
      this.isPlaying = true;

      source.onended = () => {
        if (this.playbackContext && this.playbackContext.currentTime >= this.nextPlayTime - 0.1) {
          this.isPlaying = false;
          if (this.isLiveReady) {
            this.onStateChange("listening");
          }
        }
      };
    } catch (e) {
      console.error("Error playing chunk", e);
    }
  }

  private stopPlayback() {
    if (this.playbackContext) {
      this.playbackContext.close().catch(() => {});
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      this.playbackContext = new AudioContextClass({ sampleRate: OUTPUT_SAMPLE_RATE });
      this.nextPlayTime = this.playbackContext.currentTime;
      this.isPlaying = false;
    }
  }

  stop() {
    this.isStopped = true;
    this.isLiveReady = false;
    const wasActive = Boolean(this.ws || this.mediaStream || this.audioContext);
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    if (this.silentGain) {
      this.silentGain.disconnect();
      this.silentGain = null;
    }
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.audioContext) {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    if (this.playbackContext) {
      this.playbackContext.close().catch(() => {});
      this.playbackContext = null;
      this.isPlaying = false;
    }

    if (this.ws) {
      const wsToClose = this.ws;
      this.ws = null;
      if (wsToClose.readyState === WebSocket.OPEN || wsToClose.readyState === WebSocket.CONNECTING) {
        wsToClose.close();
      }
    }

    this.onStateChange("idle");
    if (wasActive) {
      this.onClose();
    }
  }

  sendText(text: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "text", text }));
    }
  }
}
