import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {defineConfig} from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 800,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'react-vendor',
                test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 40,
              },
              {
                name: 'firebase-vendor',
                test: /[\\/]node_modules[\\/](firebase|@firebase)[\\/]/,
                priority: 35,
              },
              {
                name: 'icons-vendor',
                test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
                priority: 30,
              },
              {
                name: 'excel-vendor',
                test: /[\\/]node_modules[\\/](xlsx|cfb|codepage|crc-32|adler-32|ssf|wmf|word|frac)[\\/]/,
                priority: 25,
              },
              {
                name: 'pdf-fontkit',
                test: /[\\/]node_modules[\\/]@pdf-lib[\\/]fontkit[\\/]/,
                priority: 28,
              },
              {
                name: 'pdf-lib-vendor',
                test: /[\\/]node_modules[\\/](pdf-lib|@pdf-lib[\\/]standard-fonts|@pdf-lib[\\/]upng|pako|arabic-persian-reshaper|bidi-js)[\\/]/,
                priority: 25,
              },
              {
                name: 'pdf-reader',
                test: /[\\/]node_modules[\\/]pdfjs-dist[\\/]/,
                priority: 25,
              },
              {
                name: 'ocr-vendor',
                test: /[\\/]node_modules[\\/](tesseract\.js|tesseract\.js-core|bmp-js|idb-keyval|is-url|regenerator-runtime|wasm-feature-detect|zlibjs)[\\/]/,
                priority: 25,
              },
            ],
          },
        },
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
