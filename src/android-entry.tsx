import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installAndroidAssistant } from './android-assistant';

document.body.classList.add('android-app');
installAndroidAssistant();

createRoot(document.getElementById('root')!).render(<App />);
