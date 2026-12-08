# Saanvi-AI (Windows, Electron)

Streams meeting audio you are authorised to process to Deepgram for live transcription, and uses Claude to suggest concise interview answers from spoken questions.

## Requirements
Windows 10/11 (x64), Node.js 22+, a Deepgram API key, and an Anthropic API key.

## Run from source
Replace the `DEEPGRAM_API_KEY` and `ANTHROPIC_API_KEY` placeholders near the top of `main.cjs` with your own keys before running the app.

**Keep this change local.** `main.cjs` is tracked by Git; do not commit or push it after adding real keys. Use newly rotated keys, and never paste keys into chat.

Then run:

    npm install
    npm run build
    npm start

Deepgram streams and transcribes audio; Claude identifies spoken questions and drafts answers. `CLAUDE_MODEL` selects the Claude model.

## Interview context
On first launch, the app creates `%USERPROFILE%\Documents\Saanvi-AI\interview-context.json` from the included template. The template includes the candidate's resume; edit the `resume` object there to keep project and experience answers accurate, then restart the app. Existing context files without a `resume` object use the resume from the included template. Resume details are sent to Anthropic with answer requests, so remove anything you do not want processed by that service.
Recent interview questions and answers are kept in memory (up to eight turns) across listening restarts so short follow-ups can use prior context. This history is cleared when the app closes and is not saved to disk.

## Build the installer
On Windows: `npm run dist` (creates `release/saanviAI.exe`).
Without a Windows machine: push the project to GitHub and run the "Build Windows installer" workflow (`.github/workflows/build.yml`); download the installer from the run's artifacts.

## How it works
1. Click **Start** to capture computer audio and microphone audio. Remote participants are heard through computer audio; nearby voices are heard through the microphone.
2. Spoken questions are transcribed continuously and answered automatically as each utterance is finalized. Answers appear while listening continues, so follow-up questions use the recent conversation.
3. Click **Stop** to end capture and finish processing any remaining speech and answers.

Start only after all participants have agreed to audio processing.

The assistant window stays visible and always on top, but its icon is hidden from the Windows taskbar. There are no keyboard shortcuts or screen-question controls.

Answers use simple, everyday English and are limited to three or four short lines by default. They start with the direct answer, then give only the most useful details. A complete code example may exceed the usual length limit when an implementation is requested. Important technical keywords are bolded, and project experience is never invented.

When a spoken question asks for an implementation or program, the answer includes usable code, a short explanation, and time/space complexity.

System and microphone audio are mixed and streamed to Deepgram while listening. The display-capture stream is used for computer audio; its video track is stopped immediately, and screen frames are not analyzed or sent to Anthropic. Audio and transcripts are held in memory only; nothing is written to disk.

## Behaviour and limits
- Electron media and display-capture permissions are granted by the app. Windows microphone privacy settings may need to allow desktop apps to access the microphone.
- System playback is captured through the display stream (Electron cannot capture a single app), so pause unrelated audio.
- Charges and the data policies of Deepgram and Anthropic apply to the audio, transcripts, and configured resume sent to their services. Set API keys in the environment; they are not stored in `main.cjs`.
- The overlay enables Electron's content protection to request exclusion from screen capture. Support depends on Windows and the screen-sharing app; some capture methods may still show it, so verify before sharing. This is not a privacy guarantee. Use only where all participants have agreed.
- Not run against live Deepgram or Claude APIs in the environment where it was written. Test with a consenting participant first.
