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

const SCREEN_SCAN_INTERVAL_MS = 1000;
const SCREEN_ANALYSIS_COOLDOWN_MS = 5000;
const MAX_VISIBLE_ITEMS = 3;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const normalizeQuestion = (question: string) => question.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const formatAnswer = (answer: string) =>
  answer.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : part
  );

export function App() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [status, setStatus] = useState('Press 1 to listen, then 2 for an answer');
  const [elapsed, setElapsed] = useState(0);
  const [waveform, setWaveform] = useState<number[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [opacity, setOpacity] = useState(1);
  const [screenMonitoring, setScreenMonitoring] = useState(false);

  const audioRef = useRef<AudioSession | null>(null);
  const screenRef = useRef<AudioSession | null>(null);
  const removePcmListener = useRef<(() => void) | null>(null);
  const transcriptionListeners = useRef<Array<() => void>>([]);
  const starting = useRef(false);
  const runId = useRef(0);
  const itemId = useRef(0);
  const lastScreenQuestion = useRef('');
  const responseQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingResponses = useRef(new Map<number, PendingResponse>());

  function teardown() {
    removePcmListener.current?.();
    removePcmListener.current = null;
    audioRef.current?.close();
    audioRef.current = null;
  }

  function stopScreenMonitoring() {
    screenRef.current = null;
    setScreenMonitoring(false);
  }

  function removeTranscriptionListeners() {
    transcriptionListeners.current.forEach((remove) => remove());
    transcriptionListeners.current = [];
  }

  function abortAll(message: string) {
    runId.current++;
    starting.current = false;
    teardown();
    stopScreenMonitoring();
    removeTranscriptionListeners();
    pendingResponses.current.clear();
    void window.assistant.cancel();
    setPhase('idle');
    setStatus(message);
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

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      const listenKey = event.code === 'Digit1' || event.code === 'Numpad1';
      const answerKey = event.code === 'Digit2' || event.code === 'Numpad2';
      const screenKey = event.code === 'Digit3' || event.code === 'Numpad3';
      const codeKey = event.code === 'Digit6' || event.code === 'Numpad6';
      if (listenKey && phase === 'idle') {
        event.preventDefault();
        start();
        return;
      }
      if (screenKey && phase === 'listening') {
        event.preventDefault();
        toggleScreenMonitoring();
        return;
      }
      if (codeKey && phase === 'listening' && !starting.current) {
        event.preventDefault();
        if (screenMonitoring) {
          void generateCodeFromScreen(runId.current);
          return;
        }
        void finish(runId.current, undefined, 'code');
        return;
      }
      if (!answerKey || phase !== 'listening' || starting.current) return;
      event.preventDefault();
      void finish(runId.current);
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [phase, screenMonitoring]);

  useEffect(() => {
    if (phase !== 'listening' || !screenMonitoring) return;
    let active = true;
    let requestPending = false;
    let screenCaptureAvailable = true;
    let queuedImage: string | null = null;
    let lastAnalysisAt = 0;
    const run = runId.current;

    async function checkScreen() {
      if (!active || requestPending || runId.current !== run || !screenCaptureAvailable) return;
      const screen = screenRef.current;
      if (!screen) return;

      let image: string | null;
      try {
        image = screen.captureScreen();
      } catch (error) {
        screenCaptureAvailable = false;
        if (active && runId.current === run) {
          stopScreenMonitoring();
          setStatus(`Screen capture failed: ${errText(error)}`);
        }
        return;
      }
      if (image) queuedImage = image;
      if (!queuedImage || Date.now() - lastAnalysisAt < SCREEN_ANALYSIS_COOLDOWN_MS) return;

      requestPending = true;
      const imageToAnalyze = queuedImage;
      queuedImage = null;
      lastAnalysisAt = Date.now();
      try {
        const analysis = await window.assistant.analyzeScreen(imageToAnalyze, 'image/jpeg');
        if (!active || runId.current !== run) return;
        if (!analysis.ok) {
          setStatus(`Screen analysis failed: ${analysis.error}`);
          return;
        }

        const question = analysis.question.trim();
        const normalized = normalizeQuestion(question);
        if (!normalized || normalized === lastScreenQuestion.current) return;
        lastScreenQuestion.current = normalized;

        const item: Item = {
          id: ++itemId.current,
          questions: [question],
          ...(analysis.answer ? { answer: analysis.answer } : { error: 'No suggested answer was returned' })
        };
        setItems((old) => [item, ...old].slice(0, MAX_VISIBLE_ITEMS));
        setStatus('On-screen question analyzed; still listening');
      } catch (error) {
        if (active && runId.current === run) setStatus(`Screen analysis failed: ${errText(error)}`);
      } finally {
        requestPending = false;
      }
    }

    void checkScreen();
    const timer = setInterval(() => void checkScreen(), SCREEN_SCAN_INTERVAL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [phase, screenMonitoring]);

  async function beginListening() {
    const run = ++runId.current;
    lastScreenQuestion.current = '';
    setItems([]);
    setPhase('listening');
    setStatus('Requesting system and microphone audio…');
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
          if (runId.current === run) setStatus(`Transcription failed: ${error}`);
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
      setStatus('Listening… press 2 for an answer or 6 for code');
    } catch (e) {
      if (runId.current === run) {
        starting.current = false;
        abortAll(errText(e));
      }
    }
  }

  function start() {
    if (phase !== 'idle' || starting.current) return;
    starting.current = true;
    void beginListening();
  }

  function toggleScreenMonitoring() {
    if (screenMonitoring) {
      stopScreenMonitoring();
      setStatus('Screen monitoring stopped; speech listening continues');
      return;
    }
    const audio = audioRef.current;
    if (phase !== 'listening' || !audio) return;
    screenRef.current = audio;
    setScreenMonitoring(true);
    setStatus('Screen monitoring active; press 6 for code');
  }

  async function generateCodeFromScreen(run: number) {
    const screen = screenRef.current;
    if (!screen) {
      setStatus('Start screen monitoring with 3 before requesting screen code');
      return;
    }

    try {
      const image = screen.captureScreen(true);
      if (!image) throw new Error('Could not capture the current screen');
      setStatus('Reading the current screen question…');
      const analysis = await window.assistant.analyzeScreen(image, 'image/jpeg');
      if (runId.current !== run) return;
      if (!analysis.ok) throw new Error(analysis.error);
      const question = analysis.question.trim();
      if (!question) {
        setStatus('No question was detected on the current screen');
        return;
      }
      queueTranscript(question, run, 'code');
    } catch (error) {
      if (runId.current === run) setStatus(`Could not read the screen question: ${errText(error)}`);
    }
  }

  function queueTranscript(transcript: string, run: number, mode: 'answer' | 'code' = 'answer') {
    if (runId.current !== run || !transcript.trim()) return;
    responseQueue.current = responseQueue.current
      .then(async () => {
        if (runId.current !== run) return;

        const requestId = ++itemId.current;
        const pending: PendingResponse = { run, transcript: transcript.trim(), itemAdded: false };
        pendingResponses.current.set(requestId, pending);
        setStatus(mode === 'code' ? 'Generating code snippet…' : 'Preparing a quick answer…');
        let response: Awaited<ReturnType<typeof window.assistant.respondToTranscript>>;
        try {
          response = await window.assistant.respondToTranscript(transcript, requestId, mode);
        } catch (error) {
          pendingResponses.current.delete(requestId);
          if (runId.current === run) {
            const message = errText(error);
            if (pending.itemAdded) {
              setItems((old) => old.map((item) => item.id === requestId ? { ...item, error: message } : item));
            }
            setStatus(`${mode === 'code' ? 'Code generation' : 'Answer generation'} failed: ${message}`);
          }
          return;
        }
        pendingResponses.current.delete(requestId);
        if (runId.current !== run) return;
        if (!response.ok) {
          if (pending.itemAdded) {
            setItems((old) => old.map((item) => item.id === requestId ? { ...item, error: response.error } : item));
          }
          setStatus(response.cancelled ? 'Response cancelled' : `${mode === 'code' ? 'Code generation' : 'Answer'} failed: ${response.error}`);
          return;
        }
        if (!response.question.trim()) {
          if (pending.itemAdded) setItems((old) => old.filter((item) => item.id !== requestId));
          setStatus(mode === 'code' ? 'No code could be generated for that question' : 'No answerable speech was detected');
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
        setStatus(mode === 'code' ? 'Code snippet ready' : 'Answer ready');
      })
      .catch((error: unknown) => {
        if (runId.current === run) {
          setStatus(`${mode === 'code' ? 'Code generation' : 'Answer generation'} failed: ${errText(error)}`);
        }
      });
  }

  async function finish(run: number, why?: string, mode: 'answer' | 'code' = 'answer') {
    if (runId.current !== run || !audioRef.current) return;
    setPhase('processing');
    stopScreenMonitoring();
    setStatus('Finishing live transcription…');
    try {
      teardown();
      const stopped = await window.assistant.stopTranscription();
      if (runId.current !== run) return;
      if (!stopped.ok) throw new Error(stopped.error);
      const transcript = stopped.transcript.trim();
      if (transcript) {
        queueTranscript(transcript, run, mode);
        await responseQueue.current;
      } else {
        setStatus('No speech detected; listening stopped');
      }
      if (runId.current !== run) return;
      removeTranscriptionListeners();
      setPhase('idle');
      if (why && !transcript) setStatus(`${why}; no speech detected`);
    } catch (error) {
      if (runId.current === run) {
        teardown();
        removeTranscriptionListeners();
        setPhase('idle');
        setStatus(errText(error));
      }
    }
  }

  const busy = phase !== 'idle';

  return (
    <main>
      <header>
        <div className="header-info">
          {phase === 'listening' && <div className="rec">● Interview audio {fmt(elapsed)}</div>}
          {phase === 'processing' && <div className="rec">Processing…</div>}
          <p role="status" className="header-status">{status}</p>
        </div>
        <div className="header-controls">
          <div className="header-actions">
            <button className="icon-button" aria-label="Start listening (1)" title="Start listening (1)" disabled={busy} onClick={start}>
              <svg className="play-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M8 5v14l11-7z" />
              </svg>
            </button>
            <button
              className="icon-button"
              aria-label="Provide answer (2)"
              title="Provide answer (2)"
              disabled={phase !== 'listening'}
              onClick={() => void finish(runId.current)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="6" y="6" width="12" height="12" rx="1" />
              </svg>
            </button>
            <button
              className="screen-monitor-button"
              title={screenMonitoring ? 'Stop screen monitoring (3)' : 'Start screen monitoring (3)'}
              aria-pressed={screenMonitoring}
              disabled={phase !== 'listening' || !audioRef.current}
              onClick={toggleScreenMonitoring}
            >
              {screenMonitoring ? 'Stop screen (3)' : 'Monitor screen (3)'}
            </button>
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
          <label className="opacity-control">
            <span>Opacity</span>
            <input
              type="range"
              min="0.4"
              max="1"
              step="0.05"
              value={opacity}
              aria-label="Window opacity"
              onChange={(e) => {
                const v = +e.target.value;
                setOpacity(v);
                void window.assistant.setOpacity(v);
              }}
            />
          </label>
        </div>
      </header>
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
        <div className="actions">
          <button disabled={!busy} onClick={() => abortAll('Cancelled, recording discarded')}>
            Cancel
          </button>
          <button
            disabled={busy}
            onClick={() => {
              setItems([]);
            }}
          >
            Clear
          </button>
        </div>
        {phase === 'listening' && (
          <div className="waveform" role="img" aria-label="Live audio waveform">
            {(waveform.length ? waveform : Array(32).fill(0)).map((level, index) => (
              <span key={index} style={{ height: `${Math.max(4, level * 40)}px` }} />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}