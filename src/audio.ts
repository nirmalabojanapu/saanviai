export interface AudioSession {
  getWaveform(): number[];
  captureScreen(force?: boolean): string | null;
  enableMicrophone(): Promise<void>;
  onPcm(callback: (chunk: ArrayBuffer) => void): () => void;
  onEnded(cb: () => void): void;
  close(): void;
}

export async function openAudio(): Promise<AudioSession> {
  const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  const screenVideo = document.createElement('video');
  screenVideo.muted = true;
  screenVideo.playsInline = true;
  screenVideo.srcObject = display;
  const stopDisplay = () => {
    screenVideo.pause();
    screenVideo.srcObject = null;
    display.getTracks().forEach((track) => track.stop());
  };
  try {
    await screenVideo.play();
    if (screenVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Timed out waiting for screen capture')), 5000);
        screenVideo.addEventListener(
          'loadeddata',
          () => {
            clearTimeout(timeout);
            resolve();
          },
          { once: true }
        );
        screenVideo.addEventListener(
          'error',
          () => {
            clearTimeout(timeout);
            reject(new Error('Could not read screen capture'));
          },
          { once: true }
        );
      });
    }
  } catch (e) {
    stopDisplay();
    throw new Error('Screen capture unavailable: ' + (e instanceof Error ? e.message : String(e)));
  }
  const sysTracks = display.getAudioTracks();
  if (!sysTracks.length) {
    stopDisplay();
    throw new Error('No system audio track available');
  }
  if (!display.getVideoTracks().length) {
    stopDisplay();
    throw new Error('No screen video track available');
  }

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
  const canvas = document.createElement('canvas');
  const canvasContext = canvas.getContext('2d', { willReadFrequently: true });
  const sampleCanvas = document.createElement('canvas');
  const columns = 64;
  const rows = 36;
  sampleCanvas.width = columns;
  sampleCanvas.height = rows;
  const sampleContext = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!canvasContext || !sampleContext) {
    stopDisplay();
    void ctx.close();
    throw new Error('Could not initialize screen analysis');
  }
  let previousScreenSamples: Uint8Array | null = null;
  const poll = setInterval(() => analyser.getByteTimeDomainData(buf), 100);
  const all = display.getTracks();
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
    captureScreen(force = false) {
      if (screenVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !screenVideo.videoWidth || !screenVideo.videoHeight) return null;
      const width = Math.min(1280, screenVideo.videoWidth);
      const height = Math.round((screenVideo.videoHeight * width) / screenVideo.videoWidth);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      sampleContext.drawImage(screenVideo, 0, 0, columns, rows);
      const pixels = sampleContext.getImageData(0, 0, columns, rows).data;
      const samples = new Uint8Array(columns * rows);
      let changedSamples = 0;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < columns; x++) {
          const pixel = (y * columns + x) * 4;
          const brightness = Math.round(pixels[pixel] * 0.299 + pixels[pixel + 1] * 0.587 + pixels[pixel + 2] * 0.114);
          const index = y * columns + x;
          samples[index] = brightness;
          if (previousScreenSamples && Math.abs(brightness - previousScreenSamples[index]) > 24) changedSamples++;
        }
      }
      const changed = !previousScreenSamples || changedSamples >= 8;
      previousScreenSamples = samples;
      if (!force && !changed) return null;
      canvasContext.drawImage(screenVideo, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      return dataUrl.slice(dataUrl.indexOf(',') + 1);
    },
    onPcm(callback) {
      pcmCallback = callback;
      return () => {
        if (pcmCallback === callback) pcmCallback = null;
      };
    },
    onEnded(cb) {
      all.forEach((track) => track.addEventListener('ended', cb, { once: true }));
    },
    close() {
      closed = true;
      clearInterval(poll);
      processor.onaudioprocess = null;
      processor.disconnect();
      silentGain.disconnect();
      microphoneSource?.disconnect();
      microphoneStream?.getTracks().forEach((track) => track.stop());
      previousScreenSamples = null;
      screenVideo.pause();
      screenVideo.srcObject = null;
      all.forEach((track) => track.stop());
      void ctx.close();
    }
  };
}
