import { useEffect, useRef, useState } from 'react';
import { openAudio, type AudioSession } from './audio';

interface Item {
  id: number;
  questions: string[];
  answer?: string;
  error?: string;
}

interface PendingResponse {
  run: number;
  transcript: string;
  itemAdded: boolean;
}

type Phase = 'idle' | 'listening' | 'processing';

const MAX_VISIBLE_ITEMS = 3;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const formatAnswer = (answer: string) =>
  answer.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : part
  );

export function App() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [status, setStatus] = useState(
    __ANDROID_BUILD__
      ? 'Start with the phone microphone; get everyone’s consent first'
      : 'Start listening to hear meeting audio and microphone voices'
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [waveform, setWaveform] = useState<number[]>([]);
  const [items, setItems] = useState<Item[]>([]);

  const audioRef = useRef<AudioSession | null>(null);
  const removePcmListener = useRef<(() => void) | null>(null);
  const transcriptionListeners = useRef<Array<() => void>>([]);
  const starting = useRef(false);
  const runId = useRef(0);
  const itemId = useRef(0);
  const processedTranscript = useRef('');
  const responseQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingResponses = useRef(new Map<number, PendingResponse>());

  function teardown() {
    removePcmListener.current?.();
    removePcmListener.current = null;
    audioRef.current?.close();
    audioRef.current = null;
  }

  function removeTranscriptionListeners() {
    transcriptionListeners.current.forEach((remove) => remove());
    transcriptionListeners.current = [];
  }

  function reportError(message: string) {
    setStatus(message);
    setErrorMessage(message);
  }

  function abortAll(message: string, isError = false) {
    runId.current++;
    starting.current = false;
    teardown();
    removeTranscriptionListeners();
    pendingResponses.current.clear();
    processedTranscript.current = '';
    void window.assistant.cancel();
    setPhase('idle');
    setStatus(message);
    setErrorMessage(isError ? message : null);
  }

  useEffect(() => {
    return () => abortAll('Stopped');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (phase !== 'listening') return;
    setElapsed(0);
    const t0 = Date.now();
    const iv = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 500);
    return () => clearInterval(iv);
  }, [phase]);

  useEffect(() => {
    if (phase !== 'listening') {
      setWaveform([]);
      return;
    }
    const iv = setInterval(() => setWaveform(audioRef.current?.getWaveform() ?? []), 100);
    return () => clearInterval(iv);
  }, [phase]);

  async function beginListening() {
    const run = ++runId.current;
    processedTranscript.current = '';
    setItems([]);
    setPhase('listening');
    setStatus('Requesting meeting and microphone audio…');
    try {
      const audio = await openAudio();
      if (runId.current !== run) {
        audio.close();
        return;
      }
      audioRef.current = audio;
      await audio.enableMicrophone();
      if (runId.current !== run) {
        audio.close();
        return;
      }
      transcriptionListeners.current = [
        window.assistant.onSpeechTranscript((transcript) => {
          const cleanTranscript = transcript.trim();
          if (runId.current !== run || !cleanTranscript) return;
          processedTranscript.current = `${processedTranscript.current} ${cleanTranscript}`.trim();
          queueTranscript(cleanTranscript, run);
        }),
        window.assistant.onAnswerDelta(({ requestId, delta }) => {
          const pending = pendingResponses.current.get(requestId);
          if (runId.current !== run || !pending || pending.run !== run || !delta) return;
          if (!pending.itemAdded) {
            pending.itemAdded = true;
            setStatus('Answer coming in; completing details…');
          }
          setItems((old) => {
            const existing = old.some((item) => item.id === requestId);
            if (!existing) {
              return [{ id: requestId, questions: [pending.transcript], answer: delta }, ...old].slice(0, MAX_VISIBLE_ITEMS);
            }
            return old.map((item) =>
              item.id === requestId ? { ...item, answer: `${item.answer || ''}${delta}` } : item
            );
          });
        }),
        window.assistant.onTranscriptionError((error) => {
          if (runId.current === run) reportError(`Transcription failed: ${error}`);
        })
      ];
      audio.onEnded(() => {
        if (runId.current === run) void finish(run, 'Audio source ended');
      });
      const started = await window.assistant.startTranscription();
      if (runId.current !== run) {
        audio.close();
        return;
      }
      if (!started.ok) throw new Error(started.error);
      removePcmListener.current = audio.onPcm((chunk) => window.assistant.sendAudioChunk(chunk));
      starting.current = false;
      setStatus(
        __ANDROID_BUILD__
          ? 'Listening through phone microphone… answers appear automatically'
          : 'Listening to meeting audio and microphone… answers appear automatically'
      );
    } catch (e) {
      if (runId.current === run) {
        starting.current = false;
        abortAll(errText(e), true);
      }
    }
  }

  function start() {
    if (phase !== 'idle' || starting.current) return;
    setErrorMessage(null);
    starting.current = true;
    void beginListening();
  }

  function queueTranscript(transcript: string, run: number) {
    if (runId.current !== run || !transcript.trim()) return;
    responseQueue.current = responseQueue.current
      .then(async () => {
        if (runId.current !== run) return;

        const requestId = ++itemId.current;
        const pending: PendingResponse = { run, transcript: transcript.trim(), itemAdded: false };
        pendingResponses.current.set(requestId, pending);
        setStatus('Preparing a quick answer…');
        let response: Awaited<ReturnType<typeof window.assistant.respondToTranscript>>;
        try {
          response = await window.assistant.respondToTranscript(transcript, requestId);
        } catch (error) {
          pendingResponses.current.delete(requestId);
          if (runId.current === run) {
            const message = errText(error);
            if (pending.itemAdded) {
              setItems((old) => old.map((item) => item.id === requestId ? { ...item, error: message } : item));
            }
            reportError(`Answer generation failed: ${message}`);
          }
          return;
        }
        pendingResponses.current.delete(requestId);
        if (runId.current !== run) return;
        if (!response.ok) {
          if (pending.itemAdded) {
            setItems((old) => old.map((item) => item.id === requestId ? { ...item, error: response.error } : item));
          }
          if (response.cancelled) setStatus('Response cancelled');
          else reportError(`Answer failed: ${response.error}`);
          return;
        }
        if (!response.question.trim()) {
          if (pending.itemAdded) setItems((old) => old.filter((item) => item.id !== requestId));
          setStatus('No interview question detected; continuing to listen');
          return;
        }

        const item: Item = {
          id: requestId,
          questions: [response.question.trim()],
          answer: response.answer.trim()
        };
        setItems((old) => {
          const existing = old.some((current) => current.id === requestId);
          if (!existing) return [item, ...old].slice(0, MAX_VISIBLE_ITEMS);
          return old.map((current) => current.id === requestId ? item : current);
        });
        setStatus('Answer ready');
      })
      .catch((error: unknown) => {
        if (runId.current === run) {
          reportError(`Answer generation failed: ${errText(error)}`);
        }
      });
  }

  async function finish(run: number, why?: string) {
    if (runId.current !== run || !audioRef.current) return;
    setPhase('processing');
    setStatus('Stopping and finishing the current answer…');
    try {
      teardown();
      const stopped = await window.assistant.stopTranscription();
      if (runId.current !== run) return;
      if (!stopped.ok) throw new Error(stopped.error);
      const transcript = stopped.transcript.trim();
      const alreadyProcessed = processedTranscript.current.trim();
      const remainingTranscript = alreadyProcessed && transcript.startsWith(alreadyProcessed)
        ? transcript.slice(alreadyProcessed.length).trim()
        : alreadyProcessed
          ? ''
          : transcript;
      if (remainingTranscript) {
        processedTranscript.current = `${alreadyProcessed} ${remainingTranscript}`.trim();
        queueTranscript(remainingTranscript, run);
      }
      await responseQueue.current;
      if (runId.current !== run) return;
      removeTranscriptionListeners();
      setPhase('idle');
      if (!transcript && !alreadyProcessed) setStatus(why ? `${why}; no speech detected` : 'No speech detected');
      else if (why) setStatus(why);
      else setStatus('Listening stopped');
    } catch (error) {
      if (runId.current === run) {
        teardown();
        removeTranscriptionListeners();
        setPhase('idle');
        reportError(errText(error));
      }
    }
  }

  const busy = phase !== 'idle';
  const controls = (
    <div className="header-controls">
      <div className="header-actions">
        <button disabled={busy} onClick={start}>Start</button>
        <button disabled={phase !== 'listening' || starting.current} onClick={() => void finish(runId.current)}>Stop</button>
        <button
          aria-label="Close"
          onClick={() => {
            abortAll('Stopped');
            void window.assistant.close();
          }}
        >
          ×
        </button>
      </div>
    </div>
  );

  return (
    <main>
      <header>
        <div className="header-info">
          {phase === 'listening' && <div className="rec">● Interview audio {fmt(elapsed)}</div>}
          {phase === 'processing' && <div className="rec">Processing…</div>}
          <p role="status" className="header-status">{status}</p>
        </div>
        {!__ANDROID_BUILD__ && controls}
      </header>
      {__ANDROID_BUILD__ && <div className="android-controls">{controls}</div>}
      <section>
        <div className="results" aria-live="polite">
          {items.map((it) => (
            <article key={it.id}>
              {it.questions.length > 0 && (
                
                <div className="q" aria-label="Question">
                  <div>{it.questions.join('\n')}</div>
                </div>
              )}
              {it.answer && (
                <div className="a" aria-label="Answer">
                  <div>{formatAnswer(it.answer)}</div>
                </div>
              )}
              {it.error && <div className="err">Answer failed: {it.error}</div>}
            </article>
          ))}
        </div>
        {phase === 'listening' && (
          <div className="waveform" role="img" aria-label="Live audio waveform">
            {(waveform.length ? waveform : Array(32).fill(0)).map((level, index) => (
              <span key={index} style={{ height: `${Math.max(4, level * 40)}px` }} />
            ))}
          </div>
        )}
      </section>
      {errorMessage && (
        <div className="error-overlay" role="alertdialog" aria-modal="true" aria-labelledby="error-title">
          <div className="error-card">
            <div className="error-icon" aria-hidden="true">!</div>
            <h2 id="error-title">Something went wrong</h2>
            <p>{errorMessage}</p>
            <button onClick={() => setErrorMessage(null)}>Dismiss</button>
          </div>
        </div>
      )}
    </main>
  );
}