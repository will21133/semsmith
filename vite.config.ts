import { defineConfig, mergeConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { onlineConfig } from './online/vite.online.ts';

const online = onlineConfig({
  id: 'semsmith',
  title: 'Semsmith online: structural equation models and mediation, free',
  text: 'Draw a path diagram in the browser and see estimates and fit at once: CFA, path analysis, mediation with bootstrap. Opens Excel, CSV and SPSS files. 在线结构方程模型和中介分析，免费，数据不上传。',
});

export default defineConfig(({ mode }) =>
  mergeConfig(
    {
      root: 'web',
      plugins: [react()],
      build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
      server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:5688' } },
    },
    mode === 'online' ? online : {},
  ),
);
