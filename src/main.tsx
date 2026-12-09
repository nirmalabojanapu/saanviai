import { createRoot } from 'react-dom/client';
import './style.css';
import { App } from './App';

if (__ANDROID_BUILD__) {
  void import('./android-entry');
} else {
  createRoot(document.getElementById('root')!).render(<App />);
}
