// this file is used only for the simulation (npm start) and not in the build of the component
import React from 'react';
import { ThemeProvider, StyledEngineProvider } from '@mui/material/styles';
import { Box, Button, CssBaseline } from '@mui/material';

import { I18n, Theme, type IobTheme, type ThemeName } from '@iobroker/gui-components';
import type { ConfigGenericProps } from '@iobroker/json-config';

import NetworkMap from './NetworkMap';
import type { MeshResponse } from './shared/types';

import en from './i18n/en.json';
import de from './i18n/de.json';

I18n.setTranslations({ en, de });

const params = new URLSearchParams(window.location.search);
I18n.setLanguage(
    (params.get('lang') || navigator.language || 'en').substring(0, 2).toLowerCase() as ioBroker.Languages,
);

/** A router with two switches in a row, as the adapter answers; `?error=not connected`, `?alive=false` */
function networkMock(): MeshResponse {
    const client = (
        mac: string,
        name: string,
        extra: Partial<MeshResponse['nodes'][number]> = {},
    ): MeshResponse['nodes'][number] => ({
        uid: `mac:${mac}`,
        name,
        mac,
        role: 'client',
        ...extra,
    });
    return {
        ts: Date.now(),
        nodes: [
            {
                uid: 'dev:1',
                name: 'RUTC50',
                mac: '20:97:27:00:00:01',
                ip: '192.168.1.1',
                model: 'RUTC5020XXXX',
                role: 'master',
                deviceClass: 'ROUTER',
            },
            {
                uid: 'dev:2',
                name: 'TSW202 Garage',
                mac: '20:97:27:00:00:02',
                ip: '192.168.1.2',
                model: 'TSW20200XXXX',
                role: 'switch',
                deviceClass: 'NETWORK_SWITCH',
            },
            {
                uid: 'dev:3',
                name: 'TSW202 Mast',
                mac: '20:97:27:00:00:03',
                ip: '192.168.1.3',
                model: 'TSW20200XXXX',
                role: 'switch',
                deviceClass: 'NETWORK_SWITCH',
            },
            client('EC:71:DB:00:00:01', 'Mast', {
                ip: '192.168.1.21',
                vendor: 'Reolink Innovation Limited',
                deviceClass: 'CAMERA',
            }),
            client('EC:71:DB:00:00:02', 'Back', {
                ip: '192.168.1.22',
                vendor: 'Reolink Innovation Limited',
                deviceClass: 'CAMERA',
            }),
            client('B8:27:EB:00:00:01', 'frigate', {
                ip: '192.168.1.30',
                vendor: 'Raspberry Pi Foundation',
                deviceClass: 'CIRCUIT_BOARD',
            }),
            client('02:00:00:00:00:01', 'iobroker', { ip: '192.168.1.129', randomMac: true }),
            client('5A:11:22:33:44:55', 'phone-anna', {
                ip: '192.168.1.60',
                randomMac: true,
                deviceClass: 'SMARTPHONE',
                configured: 'Anna',
            }),
            client('34:5F:45:00:00:01', 'shellyflood-345F45000001', {
                ip: '192.168.1.70',
                vendor: 'Espressif Inc.',
                deviceClass: 'CIRCUIT_BOARD',
            }),
            client('6E:00:00:00:00:01', '', { randomMac: true, deviceClass: 'SMARTPHONE', configured: 'Max' }),
        ],
        links: [
            { from: 'dev:1', to: 'dev:2', type: 'LAN', state: 'CONNECTED', interface: 'LAN ↔ port1' },
            { from: 'dev:2', to: 'dev:3', type: 'LAN', state: 'CONNECTED', interface: 'port4 ↔ port7' },
            { from: 'dev:3', to: 'mac:EC:71:DB:00:00:01', type: 'LAN', state: 'CONNECTED', interface: 'port2' },
            { from: 'dev:3', to: 'mac:EC:71:DB:00:00:02', type: 'LAN', state: 'CONNECTED', interface: 'port1' },
            { from: 'dev:2', to: 'mac:B8:27:EB:00:00:01', type: 'LAN', state: 'CONNECTED', interface: 'port2' },
            { from: 'dev:1', to: 'mac:02:00:00:00:00:01', type: 'LAN', state: 'CONNECTED', interface: 'LAN' },
            { from: 'dev:1', to: 'mac:5A:11:22:33:44:55', type: 'WLAN', state: 'CONNECTED', interface: 'Home_5G' },
            { from: 'dev:1', to: 'mac:34:5F:45:00:00:01', type: 'LAN', state: 'DISCONNECTED', interface: 'LAN' },
        ],
        warnings: params.get('warning') ? ['192.168.1.4: no answer over SNMP'] : undefined,
    };
}

const mockSocket = {
    getState: (): Promise<ioBroker.State> =>
        Promise.resolve({ val: params.get('alive') !== 'false' } as ioBroker.State),
    sendTo: (): Promise<unknown> =>
        new Promise(resolve =>
            setTimeout(
                () =>
                    resolve(params.get('error') ? { error: params.get('error'), nodes: [], links: [] } : networkMock()),
                300,
            ),
        ),
};

export default function App(): React.JSX.Element {
    const [themeName, setThemeName] = React.useState<ThemeName>((params.get('theme') as ThemeName) || 'light');
    const theme: IobTheme = React.useMemo(() => Theme(themeName), [themeName]);

    const oContext = {
        adapterName: 'teltonika',
        instance: 0,
        socket: mockSocket,
        themeType: theme.palette.mode,
        theme,
        _themeName: themeName,
        isFloatComma: true,
        dateFormat: 'DD.MM.YYYY',
        forceUpdate: () => {},
        systemConfig: {} as ioBroker.SystemConfigCommon,
        onCommandRunning: (): void => {},
    } as unknown as ConfigGenericProps['oContext'];

    return (
        <StyledEngineProvider injectFirst>
            <ThemeProvider theme={theme}>
                <CssBaseline />
                <Box sx={{ p: 2, minHeight: '100vh', backgroundColor: theme.palette.background.default }}>
                    <Button
                        sx={{ mb: 2 }}
                        variant="outlined"
                        onClick={() => setThemeName(themeName === 'dark' ? 'light' : 'dark')}
                    >
                        {themeName === 'dark' ? 'light' : 'dark'}
                    </Button>
                    <NetworkMap
                        key={themeName}
                        oContext={oContext}
                        alive
                        changed={false}
                        themeName={themeName}
                        common={{}}
                        attr="_network"
                        data={{}}
                        originalData={{}}
                        onError={() => {}}
                        onChange={() => {}}
                        schema={{
                            type: 'custom',
                            url: '',
                            i18n: true,
                            name: 'ConfigCustomTeltonikaSet/Components/NetworkMap',
                        }}
                    />
                </Box>
            </ThemeProvider>
        </StyledEngineProvider>
    );
}
