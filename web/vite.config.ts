import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { pdfFiles } from './pdf-files';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, '.');
  for (const name of ['VITE_COGNITO_DOMAIN', 'VITE_COGNITO_CLIENT_ID']) {
    if (command === 'build' && !env[name]) throw new Error(`${name} is not set`);
  }
  // Small files stay separate: the content policy blocks inlined ones.
  return { plugins: [react(), pdfFiles], build: { assetsInlineLimit: 0 } };
});
