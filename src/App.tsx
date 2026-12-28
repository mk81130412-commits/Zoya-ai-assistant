import React, { useState, useEffect, useRef, useCallback } from "react";
import { Mic, MicOff, Send, Volume2, VolumeX, Trash2, MessageSquare } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { motion, AnimatePresence } from "motion/react";
import { getZoyaResponse, getZoyaAudio, resetZoyaSession } from "./services/geminiService";
import { processCommand } from "./services/commandService";
import { LiveSessionManager } from "./services/liveService";
import PermissionModal from "./components/PermissionModal";
import Visualizer from "./components/Visualizer";
import { playPCM } from "./utils/audioUtils";
import { ChatMessage, AppState } from "./types";

const DEFAULT_VOICE = "Kore";

function createInitialMessage(): ChatMessage {
  return {
    id: "init-1",
    sender: "zoya",
    text: "Haan ji Ashwani! Main hoon **Zoya**. Bolo, aaj kya karna hai?",
    timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  };
}

export default function App() {
  const [appState, setAppState] = useState<AppState>("idle");
  const [isMuted, setIsMuted] = useState(false);
  const [showPermissionModal, setShowPermissionModal] = useState(false);
  const [isSessionActive, setIsSessionActive] = useState(false);
  const [showChat, setShowChat] = useState(true);
  const [inputText, setInputText] = useState("");

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const saved = localStorage.getItem("zoya_chat_history");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      } catch (e) {
        console.error("Failed to parse chat history", e);
      }
    }
    return [createInitialMessage()];
  });

  const messagesRef = useRef(messages);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const liveSessionRef = useRef<LiveSessionManager | null>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    messagesRef.current = messages;
    localStorage.setItem("zoya_chat_history", JSON.stringify(messages));
    if (showChat) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, showChat]);

  useEffect(() => {
    if (liveSessionRef.current) {
      liveSessionRef.current.isMuted = isMuted;
    }
  }, [isMuted]);

  useEffect(() => {
    return () => {
      if (liveSessionRef.current) {
        liveSessionRef.current.stop();
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const handleSendMessage = useCallback(
    async (textPrompt: string) => {
      const trimmed = textPrompt.trim();
      if (!trimmed) return;

      const userMsg: ChatMessage = {
        id: Date.now().toString(),
        sender: "user",
        text: trimmed,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };

      setMessages((prev) => [...prev, userMsg]);
      setShowChat(true);

      if (isSessionActive && liveSessionRef.current) {
        liveSessionRef.current.sendText(trimmed);
        return;
      }

      setAppState("processing");

      const commandResult = processCommand(trimmed);

      if (commandResult.isBrowserAction) {
        const responseText = commandResult.action;
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now().toString() + "-z",
            sender: "zoya",
            text: responseText,
            timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          },
        ]);

        if (!isMuted) {
          setAppState("speaking");
          const audioBase64 = await getZoyaAudio(responseText, DEFAULT_VOICE);
          if (audioBase64) {
            await playPCM(audioBase64);
          }
        }

        setAppState("idle");

        if (commandResult.url) {
          setTimeout(() => {
            window.open(commandResult.url, "_blank", "noopener,noreferrer");
          }, 1200);
        }
        return;
      }

      const zoyaMsgId = Date.now().toString() + "-z";
      const zoyaTimestamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      let createdBubble = false;

      try {
        const responseText = await getZoyaResponse(
          trimmed,
          messagesRef.current,
          (partialText) => {
            if (!createdBubble) {
              createdBubble = true;
              setMessages((prev) => [
                ...prev,
                {
                  id: zoyaMsgId,
                  sender: "zoya",
                  text: partialText,
                  timestamp: zoyaTimestamp,
                },
              ]);
            } else {
              setMessages((prev) =>
                prev.map((m) => (m.id === zoyaMsgId ? { ...m, text: partialText } : m))
              );
            }
          }
        );

        if (!createdBubble) {
          setMessages((prev) => [
            ...prev,
            {
              id: zoyaMsgId,
              sender: "zoya",
              text: responseText,
              timestamp: zoyaTimestamp,
            },
          ]);
        }

        if (!isMuted) {
          setAppState("speaking");
          const audioBase64 = await getZoyaAudio(responseText, DEFAULT_VOICE);
          if (audioBase64) {
            await playPCM(audioBase64);
          }
        }
      } catch (error) {
        const errMessage =
          error instanceof Error ? error.message : "Failed to reach Gemini API.";
        const displayError = `⚠️ ${errMessage}`;
        if (!createdBubble) {
          setMessages((prev) => [
            ...prev,
            {
              id: zoyaMsgId,
              sender: "zoya",
              text: displayError,
              timestamp: zoyaTimestamp,
            },
          ]);
        } else {
          setMessages((prev) =>
            prev.map((m) => (m.id === zoyaMsgId ? { ...m, text: displayError } : m))
          );
        }
      }

      setAppState("idle");
    },
    [isMuted, isSessionActive]
  );

  const startBrowserVoiceFallback = useCallback(() => {
    const SpeechRecognitionClass =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognitionClass) {
      setShowChat(true);
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now().toString() + "-sr-err",
          sender: "zoya",
          text: "⚠️ Voice recognition is not supported in this browser. Please type your message below.",
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
      setIsSessionActive(false);
      setAppState("idle");
      return;
    }

    try {
      const recognition = new SpeechRecognitionClass();
      recognition.lang = "hi-IN";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;

      recognition.onstart = () => {
        setIsSessionActive(true);
        setAppState("listening");
      };

      recognition.onresult = (event: any) => {
        const transcript = event?.results?.[0]?.[0]?.transcript;
        if (typeof transcript === "string" && transcript.trim()) {
          handleSendMessage(transcript.trim());
        }
      };

      recognition.onerror = (event: any) => {
        if (event?.error === "not-allowed" || event?.error === "service-not-allowed") {
          setShowPermissionModal(true);
        }
        setIsSessionActive(false);
        recognitionRef.current = null;
        setAppState("idle");
      };

      recognition.onend = () => {
        setIsSessionActive(false);
        recognitionRef.current = null;
        setAppState((prev) => (prev === "listening" ? "idle" : prev));
      };

      recognition.start();
    } catch (err) {
      console.error("SpeechRecognition error:", err);
      setIsSessionActive(false);
      recognitionRef.current = null;
      setAppState("idle");
    }
  }, [handleSendMessage]);

  const toggleSession = async () => {
    if (isSessionActive) {
      setIsSessionActive(false);
      if (liveSessionRef.current) {
        liveSessionRef.current.stop();
        liveSessionRef.current = null;
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
      setAppState("idle");
      resetZoyaSession();
      return;
    }

    // Detect Netlify serverless hosting where persistent WebSockets are unavailable
    try {
      const healthRes = await fetch("/api/health", { cache: "no-store" });
      if (healthRes.ok) {
        const health = await healthRes.json();
        if (health?.platform === "netlify") {
          startBrowserVoiceFallback();
          return;
        }
      }
    } catch {
      // Proceed to Live WebSocket attempt below
    }

    try {
      setIsSessionActive(true);
      resetZoyaSession();

      const session = new LiveSessionManager();
      session.isMuted = isMuted;
      session.voiceName = DEFAULT_VOICE;
      liveSessionRef.current = session;

      session.onStateChange = (state) => {
        setAppState(state);
      };

      session.onMessage = (sender, text) => {
        setShowChat(true);
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now().toString() + "-" + Math.random().toString(36).slice(2, 6),
            sender,
            text,
            timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          },
        ]);
      };

      session.onCommand = (url) => {
        setTimeout(() => {
          window.open(url, "_blank", "noopener,noreferrer");
        }, 1000);
      };

      session.onError = (errMessage) => {
        setShowChat(true);
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now().toString() + "-err",
            sender: "zoya",
            text: `⚠️ Live Voice Error: ${errMessage}`,
            timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          },
        ]);
        setIsSessionActive(false);
        liveSessionRef.current = null;
        setAppState("idle");
      };

      session.onClose = () => {
        setIsSessionActive(false);
        liveSessionRef.current = null;
        setAppState("idle");
      };

      await session.start();
    } catch (e) {
      console.error("Failed to start Live Session", e);
      setShowPermissionModal(true);
      setIsSessionActive(false);
      setAppState("idle");
    }
  };

  const handleClearHistory = () => {
    setMessages([]);
    localStorage.removeItem("zoya_chat_history");
    resetZoyaSession();
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) return;
    handleSendMessage(inputText);
    setInputText("");
  };

  const statusText =
    appState === "listening"
      ? "Listening..."
      : appState === "processing"
      ? "Thinking..."
      : appState === "speaking"
      ? "Speaking..."
      : isSessionActive
      ? "Live Voice Active"
      : "Online";

  return (
    <div className="h-[100dvh] w-screen bg-[#02080b] text-cyan-50 flex flex-col font-sans relative overflow-hidden">
      {/* Subtle dark cyan ambient glow */}
      <div className="fixed inset-0 pointer-events-none z-0">
        <div
          className="absolute inset-0 opacity-40"
          style={{
            background:
              "radial-gradient(circle at 50% 40%, rgba(6, 182, 212, 0.16) 0%, rgba(2, 8, 11, 0) 60%)",
          }}
        />
        <div
          className="absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage:
              "linear-gradient(rgba(34,211,238,0.6) 1px, transparent 1px), linear-gradient(90deg, rgba(34,211,238,0.6) 1px, transparent 1px)",
            backgroundSize: "64px 64px",
          }}
        />
      </div>

      {/* Microphone Permission Modal */}
      {showPermissionModal && (
        <PermissionModal onClose={() => setShowPermissionModal(false)} />
      )}

      {/* Minimal Top Bar */}
      <header className="relative z-20 flex items-center justify-between px-5 py-4 sm:px-8 border-b border-cyan-500/10">
        <div className="flex items-center gap-3">
          <span
            className={`w-2 h-2 rounded-full ${
              appState === "speaking"
                ? "bg-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.9)] animate-pulse"
                : isSessionActive
                ? "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)] animate-pulse"
                : "bg-cyan-500/80"
            }`}
          />
          <h1 className="text-xl font-bold tracking-[0.25em] text-cyan-100">ZOYA</h1>
          <span className="font-mono text-[11px] uppercase tracking-widest text-cyan-400/70">
            {statusText}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowChat((v) => !v)}
            className={`p-2 rounded-full border transition-colors ${
              showChat
                ? "border-cyan-400/40 bg-cyan-500/10 text-cyan-200"
                : "border-white/10 bg-white/5 text-white/60 hover:text-white"
            }`}
            title={showChat ? "Hide chat" : "Show chat"}
          >
            <MessageSquare size={18} />
          </button>

          <button
            type="button"
            onClick={() => setIsMuted((m) => !m)}
            className={`p-2 rounded-full border transition-colors ${
              isMuted
                ? "border-red-500/40 bg-red-500/15 text-red-300"
                : "border-white/10 bg-white/5 text-cyan-100/80 hover:text-white hover:border-cyan-400/40"
            }`}
            title={isMuted ? "Unmute voice" : "Mute voice"}
          >
            {isMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearHistory}
              className="p-2 rounded-full border border-white/10 bg-white/5 text-white/60 hover:text-red-300 hover:border-red-500/40 hover:bg-red-500/10 transition-colors"
              title="Clear chat"
            >
              <Trash2 size={18} />
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-between overflow-hidden px-4 py-4">
        {/* Centerpiece Voice Orb */}
        <div
          className={`flex items-center justify-center transition-all duration-300 ${
            showChat && messages.length > 0 ? "shrink-0 py-2" : "flex-1"
          }`}
        >
          <Visualizer
            state={appState}
            isSessionActive={isSessionActive}
            onClick={toggleSession}
          />
        </div>

        {/* Simple Conversation Transcript */}
        <AnimatePresence initial={false}>
          {showChat && messages.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 12 }}
              className="w-full max-w-2xl flex-1 min-h-0 overflow-y-auto scrollbar-hide space-y-3 py-3 px-1"
            >
              {messages.map((msg) => {
                const isZoya = msg.sender === "zoya";
                return (
                  <div
                    key={msg.id}
                    className={`flex ${isZoya ? "justify-start" : "justify-end"}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm sm:text-base leading-relaxed border ${
                        isZoya
                          ? "bg-cyan-950/35 border-cyan-500/25 text-cyan-50"
                          : "bg-white/10 border-white/15 text-white"
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-0.5 font-mono text-[10px] tracking-widest uppercase text-cyan-400/70">
                        <span>{isZoya ? "ZOYA" : "YOU"}</span>
                        {msg.timestamp && (
                          <span className="text-white/35">{msg.timestamp}</span>
                        )}
                      </div>
                      <div className="prose prose-invert prose-sm max-w-none [&_p]:m-0">
                        <ReactMarkdown>{msg.text}</ReactMarkdown>
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Simple Bottom Controls */}
      <footer className="relative z-20 px-4 pb-5 pt-2 flex flex-col items-center gap-2">
        <form
          onSubmit={handleFormSubmit}
          className="w-full max-w-2xl flex items-center gap-2.5"
        >
          <button
            type="button"
            onClick={toggleSession}
            className={`shrink-0 w-12 h-12 rounded-full flex items-center justify-center border transition-all duration-200 cursor-pointer ${
              isSessionActive
                ? "bg-red-500/90 border-red-400 text-white shadow-[0_0_25px_rgba(239,68,68,0.6)] animate-pulse"
                : "bg-cyan-500/15 border-cyan-400/50 text-cyan-200 hover:bg-cyan-500/25 hover:border-cyan-300 shadow-[0_0_20px_rgba(6,182,212,0.25)]"
            }`}
            title={isSessionActive ? "Stop voice" : "Start voice"}
          >
            {isSessionActive ? <MicOff size={20} /> : <Mic size={20} />}
          </button>

          <div className="flex-1 flex items-center gap-2 rounded-full bg-white/[0.04] border border-cyan-500/25 focus-within:border-cyan-400/60 px-4 py-1.5 backdrop-blur-md transition-colors">
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Ask Zoya anything..."
              className="flex-1 bg-transparent border-none outline-none text-sm sm:text-base text-cyan-50 placeholder:text-cyan-100/35 py-1.5"
            />
            <button
              type="submit"
              disabled={!inputText.trim()}
              className="w-9 h-9 rounded-full flex items-center justify-center bg-cyan-500/20 hover:bg-cyan-500/35 disabled:opacity-30 text-cyan-200 transition-colors cursor-pointer disabled:cursor-default"
              title="Send"
            >
              <Send size={16} />
            </button>
          </div>
        </form>

        <p className="font-mono text-[10px] tracking-widest uppercase text-cyan-400/45 text-center">
          {isSessionActive
            ? "Live Voice Active • Tap mic or Zoya to stop"
            : "Tap Zoya or Mic to speak"}
        </p>
      </footer>
    </div>
  );
}
