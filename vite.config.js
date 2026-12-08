/**
 * Configurația Vite pentru WHALEDESK X.
 *
 * __WDX_TARGET__ = 'vercel': aplicația pornește pe Live și, fără o cheie personală în Setări,
 * cere datele prin funcția serverless /api/finnhub (api/finnhub.js), care adaugă cheia de pe server.
 * Cheia nu intră niciodată în bundle: FINNHUB_API_KEY nu are prefixul VITE_, deci Vite n-o expune.
 *
 * În `npm run dev` și `npm run preview`, același handler servește /api/finnhub local,
 * cu cheia citită din .env.local (vezi .env.example), exact ca pe Vercel.
 */
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import finnhubHandler from './api/finnhub.js';

/** Montează funcția serverless pe serverul de dezvoltare și pe cel de previzualizare. */
function finnhubApi() {
  const mount = (server) => {
    server.middlewares.use('/api/finnhub', (req, res, next) => {
      Promise.resolve(finnhubHandler(req, res)).catch(next);
    });
  };
  return { name: 'whaledesk-finnhub-api', configureServer: mount, configurePreviewServer: mount };
}

export default defineConfig(({ mode }) => {
  // Variabilele din .env / .env.local ajung doar în procesul Node (pentru /api/finnhub), nu în browser.
  const env = loadEnv(mode, process.cwd(), '');
  for (const name of ['FINNHUB_API_KEY', 'FINNHUB_API_BASE', 'FINNHUB_TIMEOUT_MS']) {
    if (env[name] && !process.env[name]) process.env[name] = env[name];
  }
  return {
    plugins: [react(), finnhubApi()],
    define: {
      __WDX_TARGET__: JSON.stringify('vercel'),
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
    },
  };
});
