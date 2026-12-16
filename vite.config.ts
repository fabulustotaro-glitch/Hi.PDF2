import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

const PDFJS_ASSET_DIRS = ['wasm', 'iccs', 'cmaps', 'standard_fonts'] as const;

function getMimeTypeForAsset(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.wasm') return 'application/wasm';
  if (ext === '.js' || ext === '.mjs') return 'application/javascript; charset=utf-8';
  if (ext === '.json') return 'application/json; charset=utf-8';
  return 'application/octet-stream';
}

function pdfjsAssetsPlugin(): Plugin {
  const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
  let outDir = path.resolve(__dirname, 'dist');

  return {
    name: 'pdfjs-runtime-assets',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0];
        const rel = decodeURIComponent(cleanUrl).replace(/^\/+/, '');
        const topDir = rel.split('/')[0];
        if (!PDFJS_ASSET_DIRS.includes(topDir as (typeof PDFJS_ASSET_DIRS)[number])) {
          next();
          return;
        }
        const candidate = path.resolve(pdfjsRoot, rel);
        if (!candidate.startsWith(pdfjsRoot + path.sep)) {
          next();
          return;
        }
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          res.setHeader('Content-Type', getMimeTypeForAsset(candidate));
          res.setHeader('Cache-Control', 'public, max-age=3600');
          fs.createReadStream(candidate).pipe(res);
          return;
        }
        next();
      });
    },
    writeBundle() {
      const targetRoot = path.join(outDir, 'pdfjs');
      for (const dir of PDFJS_ASSET_DIRS) {
        const src = path.join(pdfjsRoot, dir);
        const dest = path.join(targetRoot, dir);
        if (fs.existsSync(src)) {
          fs.mkdirSync(dest, { recursive: true });
          fs.cpSync(src, dest, { recursive: true });
        }
      }
    },
  };
}

export default defineConfig(() => {
  return {
    base: '/',
    plugins: [react(), tailwindcss(), pdfjsAssetsPlugin()],
    build: {
      outDir: 'dist',
      emptyOutDir: true,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
