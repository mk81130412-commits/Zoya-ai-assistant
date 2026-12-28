export type AppState = "idle" | "listening" | "processing" | "speaking" | "typing";

export interface ChatMessage {
  id: string;
  sender: "user" | "zoya";
  text: string;
  timestamp?: string;
}
