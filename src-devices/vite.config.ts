import react from '@vitejs/plugin-react';
import commonjs from 'vite-plugin-commonjs';
import { federation } from '@module-federation/vite';
import path from 'node:path';

// `npm run start` (Vite serve) sets command='serve'; production federation build uses 'build'.
// We re-route `@iobroker/dm-widgets` to a dev wrapper ONLY during serve, so the standalone dev
// harness gets a fully populated MUI/React bridge without depending on `window.__iobrokerShared__`
// being set in time. Production builds still resolve to the real package — the federation host
// supplies the bridge values at runtime.
const isDevServe = process.env.NODE_ENV !== 'production' && !process.argv.includes('build');

const config = {
    plugins: [
        federation({
            manifest: true,
            name: 'DevicesWidgetTeltonikaSet',
            filename: 'customDevices.js',
            exposes: {
                './Components': './src/Components.tsx',
                './translations': './src/translations',
            },
            remotes: {},
            // Nothing is shared, on purpose. ioBroker.devices shares nothing through federation either:
            // it publishes the React, MUI, gui-components and moment it renders with on
            // `window.__iobrokerShared__`, and `@iobroker/dm-widgets` hands them on (`React`,
            // `MuiMaterial`, `AdapterReact`, ...) together with the real `WidgetGeneric` from
            // `window.__iobrokerDmWidgets__`. The widgets take everything from there and import
            // `react` / `@mui/material` for their types only, so a bundled `@iobroker/dm-widgets`
            // (plus React's JSX runtime, which needs no React) is all they carry.
            //
            // Sharing the list of `moduleFederationShared()` did not help this bundle and hurt every
            // other one: with `loaded-first` the fallback copies registered here -- React, MUI, emotion,
            // gui-components, 8 MB of them -- were handed to whichever widget plugin loaded next, all
            // bound to *this* bundle's React, which renders nothing. The flow widget died of it with
            // `Cannot read properties of null (reading 'useContext')` inside our `@mui/material`.
            shared: {},
            dts: false,
        }),
        react(),
        commonjs(),
    ],
    resolve: isDevServe
        ? {
              // Use a regex with `^...$` so we don't accidentally also intercept sub-path
              // imports like `@iobroker/dm-widgets/modulefederation.devices.config` (used in
              // this very vite.config above).
              alias: [
                  {
                      find: /^@iobroker\/dm-widgets$/,
                      replacement: path.resolve(__dirname, 'src/dev-dm-widgets.ts'),
                  },
              ],
              tsconfigPaths: true,
          }
        : {
              tsconfigPaths: true,
          },
    server: {
        port: 3000,
        proxy: {
            '/files': 'http://localhost:8081',
            '/adapter': 'http://localhost:8081',
            '/session': 'http://localhost:8081',
            '/log': 'http://localhost:8081',
            '/lib': 'http://localhost:8081',
        },
    },
    base: './',
    build: {
        target: 'chrome89',
        outDir: './build',
        rollupOptions: {
            onwarn(warning: { code: string }, warn: (warning: { code: string }) => void): void {
                // Suppress "Module level directives cause errors when bundled" warnings
                if (warning.code === 'MODULE_LEVEL_DIRECTIVE') {
                    return;
                }
                warn(warning);
            },
        },
    },
};

export default config;
