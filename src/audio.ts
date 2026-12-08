export interface AudioSession {
  getWaveform(): number[];
  enableMicrophone(): Promise<void>;
  onPcm(callback: (chunk: ArrayBuffer) => void): () => void;
  onEnded(cb: () => void): void;
  close(): void;
}

export async function openAudio(): Promise<AudioSession> {
  const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  const stopDisplay = () => display.getTracks().forEach((track) => track.stop());
  const sysTracks = display.getAudioTracks();
  if (!sysTracks.length) {
    stopDisplay();
    throw new Error('No system audio track available');
  }
  const videoTracks = display.getVideoTracks();
  if (!videoTracks.length) {
    stopDisplay();
    throw new Error('No display video track available for system audio capture');
  }
  videoTracks.forEach((track) => track.stop());

  const ctx = new AudioContext();
  try {
    await ctx.resume();
  } catch (e) {
    stopDisplay();
    void ctx.close();
    throw new Error('Audio processing unavailable: ' + (e instanceof Error ? e.message : String(e)));
  }

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  const mixIn = ctx.createGain();
  mixIn.connect(analyser);
  ctx.createMediaStreamSource(new MediaStream(sysTracks)).connect(mixIn);
  let microphoneStream: MediaStream | null = null;
  let microphoneSource: MediaStreamAudioSourceNode | null = null;
  let microphoneRequest: Promise<void> | null = null;
  let closed = false;

  const processor = ctx.createScriptProcessor(4096, 2, 1);
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;
  mixIn.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);
  let pcmCallback: ((chunk: ArrayBuffer) => void) | null = null;
  processor.onaudioprocess = (event) => {
    const input = event.inputBuffer;
    const channels = input.numberOfChannels;
    const frames = input.length;
    const ratio = ctx.sampleRate / 16000;
    const outputLength = Math.floor(frames / ratio);
    const pcm = new Int16Array(outputLength);
    const channelData = Array.from({ length: channels }, (_, channel) => input.getChannelData(channel));
    for (let i = 0; i < outputLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(frames, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let total = 0;
      let count = 0;
      for (let frame = start; frame < end; frame++) {
        for (const data of channelData) {
          total += data[frame];
          count++;
        }
      }
      const sample = Math.max(-1, Math.min(1, total / count));
      pcm[i] = sample < 0 ? sample * 32768 : sample * 32767;
    }
    pcmCallback?.(pcm.buffer);
    for (let channel = 0; channel < event.outputBuffer.numberOfChannels; channel++) {
      event.outputBuffer.getChannelData(channel).fill(0);
    }
  };

  const buf = new Uint8Array(analyser.fftSize).fill(128);
  const poll = setInterval(() => analyser.getByteTimeDomainData(buf), 100);
  return {
    getWaveform() {
      const bars = 32;
      return Array.from({ length: bars }, (_, bar) => {
        const start = Math.floor((bar * buf.length) / bars);
        const end = Math.floor(((bar + 1) * buf.length) / bars);
        let level = 0;
        for (let i = start; i < end; i++) {
          level = Math.max(level, Math.abs(buf[i] - 128) / 128);
        }
        return level;
      });
    },
    enableMicrophone() {
      if (microphoneSource) return Promise.resolve();
      if (microphoneRequest) return microphoneRequest;
      microphoneRequest = (async () => {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (closed) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        microphoneStream = stream;
        microphoneSource = ctx.createMediaStreamSource(stream);
        microphoneSource.connect(mixIn);
      })();
      return microphoneRequest.finally(() => {
        microphoneRequest = null;
      });
    },
    onPcm(callback) {
      pcmCallback = callback;
      return () => {
        if (pcmCallback === callback) pcmCallback = null;
      };
    },
    onEnded(cb) {
      sysTracks.forEach((track) => track.addEventListener('ended', cb, { once: true }));
      microphoneStream?.getTracks().forEach((track) => track.addEventListener('ended', cb, { once: true }));
    },
    close() {
      closed = true;
      clearInterval(poll);
      processor.onaudioprocess = null;
      processor.disconnect();
      silentGain.disconnect();
      microphoneSource?.disconnect();
      microphoneStream?.getTracks().forEach((track) => track.stop());
      stopDisplay();
      void ctx.close();
    }
  };
}
