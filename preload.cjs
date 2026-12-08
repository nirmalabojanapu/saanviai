'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('assistant', {
  startTranscription: () => ipcRenderer.invoke('startTranscription'),
  sendAudioChunk: (chunk) => ipcRenderer.send('audio-chunk', chunk),
  stopTranscription: () => ipcRenderer.invoke('stopTranscription'),
  respondToTranscript: (transcript, requestId, mode) => ipcRenderer.invoke('respondToTranscript', transcript, requestId, mode),
  onAnswerDelta: (callback) => {
    const listener = (_event, update) => callback(update);
    ipcRenderer.on('answer-delta', listener);
    return () => ipcRenderer.removeListener('answer-delta', listener);
  },
  onSpeechTranscript: (callback) => {
    const listener = (_event, transcript) => callback(transcript);
    ipcRenderer.on('speech-transcript', listener);
    return () => ipcRenderer.removeListener('speech-transcript', listener);
  },
  onSpeechActivity: (callback) => {
    const listener = (_event, active) => callback(active);
    ipcRenderer.on('speech-activity', listener);
    return () => ipcRenderer.removeListener('speech-activity', listener);
  },
  onTranscriptionError: (callback) => {
    const listener = (_event, error) => callback(error);
    ipcRenderer.on('transcription-error', listener);
    return () => ipcRenderer.removeListener('transcription-error', listener);
  },
  analyzeScreen: (image, mime) => ipcRenderer.invoke('analyzeScreen', image, mime),
  cancel: () => ipcRenderer.invoke('cancel'),
  setOpacity: (v) => ipcRenderer.invoke('opacity', v),
  close: () => ipcRenderer.invoke('close')
});
