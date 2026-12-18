import {desktopValidators} from '../scripts/desktop-validators';
import {packageNotices} from '../scripts/package-notices';
import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {splitVendorChunkPlugin} from 'vite';
import {createHtmlPlugin} from 'vite-plugin-html';
import fs from 'fs';

const deviceProfiles: {vendorId: string; productId: string}[] = JSON.parse(
  fs.readFileSync('../definitions/devices.json', 'utf8'),
);
const hash = fs.readFileSync('public/definitions/hash.json', 'utf8');

// https://vitejs.dev/config/
export default defineConfig(({mode}) => ({
  publicDir: mode === 'desktop' ? false : 'public',
  define: {
    __KEYPULSE_VERSION__: JSON.stringify(
      JSON.parse(fs.readFileSync('../package.json', 'utf8')).displayVersion,
    ),
  },
  plugins: [
    mode === 'desktop' && desktopValidators(),
    mode === 'desktop' && {
      name: 'keypulse-desktop-assets',
      generateBundle() {
        for (const fileName of [
          'favicon.ico',
          'favicon-16x16.png',
          'favicon-32x32.png',
          'keypulse.svg',
          ...[
            'hash',
            'keyboard_names',
            'supported_kbs',
            ...deviceProfiles.map(
              (p) => 'v3/' + parseInt(p.vendorId + p.productId, 16),
            ),
          ].map((name) => 'definitions/' + name + '.json'),
        ]) {
          this.emitFile({
            type: 'asset',
            fileName,
            source: fs.readFileSync(path.resolve('public', fileName)),
          });
        }
      },
      writeBundle(_, bundle) {
        const modules = Object.values(bundle).flatMap((file) =>
          file.type === 'chunk' ? Object.keys(file.modules) : [],
        );
        fs.writeFileSync(
          '../public/renderer-notices.txt',
          packageNotices(modules),
        );
        fs.writeFileSync(
          '../public/desktop-files.json',
          JSON.stringify(Object.keys(bundle).sort()),
        );
      },
    },
    react(),
    createHtmlPlugin({
      inject: {
        data: {
          hash,
        },
      },
    }),
    splitVendorChunkPlugin(),
  ],
  assetsInclude: ['**/*.glb'],
  envDir: '.',
  server: {open: true},
  resolve: {
    alias: {
      ...(mode === 'desktop'
        ? {'../Routes': path.resolve(__dirname, 'src/DesktopRoutes.tsx')}
        : {}),
      src: path.resolve(__dirname, './src'),
      assets: path.resolve(__dirname, './src/assets'),
    },
  },
  optimizeDeps: {
    include: ['@the-via/reader'],
    esbuildOptions: {
      // Node.js global to browser globalThis
      define: {
        global: 'globalThis',
      },
      // Enable esbuild polyfill plugins
      plugins: [],
    },
  },
}));
