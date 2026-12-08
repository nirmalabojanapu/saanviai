/// <reference types="vite/client" />
type Result<T> = ({ ok: true } & T) | { ok: false; cancelled?: boolean; error: string };
interface Window {
  assistant: {
    startTranscription(): Promise<Result<{ started: boolean }>>;
    sendAudioChunk(chunk: ArrayBuffer): void;
    stopTranscription(): Promise<Result<{ stopped: boolean; transcript: string }>>;
    respondToTranscript(
      transcript: string,
      requestId: number,
      mode?: 'answer' | 'code'
    ): Promise<Result<{ question: string; answer: string }>>;
    onAnswerDelta(callback: (update: { requestId: number; delta: string }) => void): () => void;
    onSpeechTranscript(callback: (transcript: string) => void): () => void;
    onSpeechActivity(callback: (active: boolean) => void): () => void;
    onTranscriptionError(callback: (error: string) => void): () => void;
    analyzeScreen(image: string, mime: string): Promise<Result<{ question: string; answer: string }>>;
    cancel(): Promise<unknown>;
    setOpacity(v: number): Promise<unknown>;
    close(): Promise<unknown>;
  };
}
