# Saanvi-AI (Windows, Electron)

Streams meeting audio you are authorised to process to Deepgram for live transcription, and uses Claude to suggest answers and analyze visible screen questions.

## Requirements
Windows 10/11 (x64), Node.js 22+, a Deepgram API key, and an Anthropic API key.

## Run from source
Set `DEEPGRAM_API_KEY` and `ANTHROPIC_API_KEY` in the environment before running the app; do not put keys in source code or commit them. In PowerShell:

    $env:DEEPGRAM_API_KEY = 'your-deepgram-api-key'
    $env:ANTHROPIC_API_KEY = 'your-anthropic-api-key'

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

## How it works (1.2)
1. After launch, press **1** while the app window is focused (or click Start listening). The app requests system-audio and microphone access and starts listening. Use it only after all participants have agreed to audio processing.
2. Press **2** (or click Provide answer) to stop listening and process all captured participant speech into one suggested answer. No answer is generated from speech until you press **2**.
3. While listening, press **3** or click **Monitor screen (3)** to start continuous screen analysis and receive suggested answers from visible questions. Press **3** again or click **Stop screen (3)** to stop screen analysis; speech listening continues.
4. Click **Cancel** to stop streaming and discard captured speech without requesting an answer.
5. Press **6** to capture and read the current screen question, then generate code, while screen monitoring. Without screen monitoring, **6** stops listening and generates code from the captured speech.

The assistant window stays visible and always on top, but its icon is hidden from the Windows taskbar.

Answers use simple, everyday English and are limited to three or four short lines by default. They start with the direct answer, then give only the most useful details. For screen-based programming implementation questions, a complete minimal code example comes first and may exceed the usual length limit. Important technical keywords are bolded, and project experience is never invented.

Code responses requested with **6** include the program first, then a short explanation and time/space complexity. These sections may exceed the usual answer length limit.

System and microphone audio are streamed to Deepgram while listening, and microphone access is required. The display stream is active for system-audio capture, but screen frames are analyzed and sent to Anthropic only while screen monitoring is enabled. Audio and screen captures are held in memory only; nothing is written to disk. Screen changes may include private information, so close sensitive content before enabling screen monitoring.

## Earlier changes (1.1)
- Screen frames are sampled locally; only changed frames are sent to Claude. System and microphone audio are mixed before streaming.
- Stop/Cancel aborts in-flight requests; errors return as results instead of IPC exceptions.
- Stricter model/key/payload validation; navigation, permissions and CSP locked down; single instance.
- Resizable window, native opacity, and a visible "Listening" indicator.

## Behaviour and limits
- Electron media and display-capture permissions are granted by the app. Windows microphone privacy settings may need to allow desktop apps to access the microphone.
- System playback is captured through the display stream (Electron cannot capture a single app), so pause other audio.
- Charges and the data policies of Deepgram and Anthropic apply to the audio, text, configured resume, and screen images sent to their services. API keys are stored in `main.cjs`, not entered in the window. Keep this source private; do not distribute a build containing your personal keys.
- The overlay enables Electron's content protection to request exclusion from screen capture. Support depends on Windows and the screen-sharing app; some capture methods may still show it, so verify before sharing. This is not a privacy guarantee. Use only where all participants have agreed.
- Not run against live Deepgram or Claude APIs in the environment where it was written. Test with a consenting participant first.
