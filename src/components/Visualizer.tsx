import React, { useEffect, useRef } from "react";
import { motion } from "motion/react";
import { AppState } from "../types";

interface VisualizerProps {
  state: AppState;
  isSessionActive: boolean;
  onClick?: () => void;
}

export default function Visualizer({ state, isSessionActive, onClick }: VisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animId: number;
    const size = 320;
    canvas.width = size;
    canvas.height = size;
    let step = 0;

    const render = () => {
      step += state === "speaking" ? 0.08 : state === "processing" ? 0.06 : 0.035;
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const baseRadius = 112;
      const bars = 72;

      const strokeColor =
        state === "speaking"
          ? "rgba(34, 211, 238, 0.95)"
          : state === "listening"
          ? "rgba(56, 189, 248, 0.9)"
          : state === "processing"
          ? "rgba(125, 211, 252, 0.85)"
          : "rgba(34, 211, 238, 0.25)";

      ctx.save();
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = state === "idle" ? 1.5 : 2.2;
      ctx.lineCap = "round";

      if (state !== "idle") {
        ctx.shadowBlur = 12;
        ctx.shadowColor = "rgba(34, 211, 238, 0.7)";
      }

      for (let i = 0; i < bars; i++) {
        const angle = (i / bars) * Math.PI * 2;
        let len = 4;

        if (state === "speaking") {
          len =
            10 +
            Math.abs(Math.sin(step * 2.4 + i * 0.35)) * 18 +
            Math.abs(Math.cos(step * 1.6 - i * 0.2)) * 8;
        } else if (state === "listening") {
          len = 6 + Math.abs(Math.sin(step * 1.5 + i * 0.3)) * 10;
        } else if (state === "processing") {
          len = 5 + Math.max(0, Math.sin(step * 2.8 - i * 0.28)) * 14;
        } else {
          len = 3 + Math.sin(step + i * 0.25) * 2;
        }

        const x1 = cx + Math.cos(angle) * baseRadius;
        const y1 = cy + Math.sin(angle) * baseRadius;
        const x2 = cx + Math.cos(angle) * (baseRadius + len);
        const y2 = cy + Math.sin(angle) * (baseRadius + len);

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }

      ctx.restore();
      animId = requestAnimationFrame(render);
    };

    render();
    return () => cancelAnimationFrame(animId);
  }, [state]);

  const statusLabel = (() => {
    switch (state) {
      case "listening":
        return "LISTENING";
      case "processing":
        return "THINKING";
      case "speaking":
        return "SPEAKING";
      case "typing":
        return "TYPING";
      default:
        return isSessionActive ? "LIVE" : "TAP TO TALK";
    }
  })();

  const ringColor =
    state === "speaking"
      ? "border-cyan-300/70"
      : state === "listening"
      ? "border-sky-400/70"
      : state === "processing"
      ? "border-cyan-400/60"
      : "border-cyan-500/30";

  const glowColor =
    state === "speaking"
      ? "shadow-[0_0_80px_rgba(34,211,238,0.45)]"
      : state === "listening"
      ? "shadow-[0_0_65px_rgba(56,189,248,0.35)]"
      : state === "processing"
      ? "shadow-[0_0_55px_rgba(34,211,238,0.3)]"
      : "shadow-[0_0_40px_rgba(6,182,212,0.18)]";

  const spinDuration =
    state === "processing" ? 3 : state === "speaking" ? 6 : state === "listening" ? 8 : 20;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={isSessionActive ? "Stop live voice session" : "Start live voice session"}
      className="group relative flex items-center justify-center w-64 h-64 sm:w-72 sm:h-72 md:w-80 md:h-80 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 cursor-pointer select-none"
    >
      {/* Ambient glow */}
      <motion.div
        animate={
          state === "speaking"
            ? { scale: [1, 1.12, 0.98, 1.08, 1], opacity: [0.35, 0.55, 0.35] }
            : state === "listening"
            ? { scale: [1, 1.06, 1], opacity: [0.28, 0.45, 0.28] }
            : { scale: [1, 1.03, 1], opacity: [0.18, 0.26, 0.18] }
        }
        transition={{
          duration: state === "speaking" ? 0.9 : state === "listening" ? 1.8 : 3.5,
          repeat: Infinity,
          ease: "easeInOut" as const,
        }}
        className="absolute w-48 h-48 sm:w-56 sm:h-56 rounded-full bg-cyan-500/30 blur-3xl pointer-events-none"
      />

      {/* Reactive circular waveform */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none"
      />

      {/* Outer dashed ring */}
      <motion.div
        animate={{ rotate: 360 }}
        transition={{ duration: spinDuration, repeat: Infinity, ease: "linear" as const }}
        className={`absolute w-[84%] h-[84%] rounded-full border border-dashed ${ringColor} pointer-events-none`}
      />

      {/* Inner rotating arc ring */}
      <motion.div
        animate={{ rotate: -360 }}
        transition={{ duration: spinDuration * 0.75, repeat: Infinity, ease: "linear" as const }}
        className={`absolute w-[68%] h-[68%] rounded-full border ${ringColor} border-t-cyan-300 border-b-transparent border-l-transparent pointer-events-none`}
      />

      {/* Core ZOYA sphere */}
      <motion.div
        animate={
          state === "speaking"
            ? { scale: [1, 1.05, 0.98, 1.04, 1] }
            : state === "listening"
            ? { scale: [1, 1.03, 1] }
            : { scale: 1 }
        }
        transition={{
          duration: state === "speaking" ? 0.7 : 1.6,
          repeat: state === "idle" ? 0 : Infinity,
          ease: "easeInOut" as const,
        }}
        className={`relative z-10 w-[56%] h-[56%] rounded-full bg-gradient-to-b from-[#071f29] via-[#04131a] to-[#02080b] border ${ringColor} ${glowColor} flex flex-col items-center justify-center transition-all duration-300 group-hover:border-cyan-300/80`}
      >
        <span className="font-sans text-3xl sm:text-4xl font-bold tracking-[0.28em] pl-[0.28em] text-cyan-100 drop-shadow-[0_0_18px_rgba(34,211,238,0.6)]">
          ZOYA
        </span>
        <span className="mt-1 font-mono text-[10px] sm:text-[11px] tracking-[0.24em] pl-[0.24em] text-cyan-400/85">
          {statusLabel}
        </span>
      </motion.div>
    </button>
  );
}
