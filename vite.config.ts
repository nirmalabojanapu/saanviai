import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => {
  const androidBuild = mode === 'android';
  return {
    base: './',
    define: {
      __ANDROID_BUILD__: JSON.stringify(androidBuild),
      __ANDROID_DEEPGRAM_API_KEY__: JSON.stringify(androidBuild ? process.env.ANDROID_DEEPGRAM_API_KEY || '' : ''),
      __ANDROID_ANTHROPIC_API_KEY__: JSON.stringify(androidBuild ? process.env.ANDROID_ANTHROPIC_API_KEY || '' : '')
    },
    plugins: [{
      name: 'android-api-content-security-policy',
      transformIndexHtml(html) {
        if (!androidBuild) return html;
        return html.replace(
          "connect-src 'none'",
          "connect-src 'self' https://api.anthropic.com wss://api.deepgram.com"
        );
      }
    }]
  };
});
