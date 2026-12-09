/// <reference types="vite/client" />
declare const __ANDROID_BUILD__: boolean;
declare const __ANDROID_DEEPGRAM_API_KEY__: string;
declare const __ANDROID_ANTHROPIC_API_KEY__: string;
type Result<T> = ({ ok: true } & T) | { ok: false; cancelled?: boolean; error: string };
interface Window {
  assistant: {
    startTranscription(): Promise<Result<{ started: boolean }>>;
    sendAudioChunk(chunk: ArrayBuffer): void;
    stopTranscription(): Promise<Result<{ stopped: boolean; transcript: string }>>;
    respondToTranscript(transcript: string, requestId: number): Promise<Result<{ question: string; answer: string }>>;
    onAnswerDelta(callback: (update: { requestId: number; delta: string }) => void): () => void;
    onSpeechTranscript(callback: (transcript: string) => void): () => void;
    onSpeechActivity(callback: (active: boolean) => void): () => void;
    onTranscriptionError(callback: (error: string) => void): () => void;
    cancel(): Promise<unknown>;
    close(): Promise<unknown>;
  };
}
