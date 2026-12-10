import type React from 'react';

// important to import from the package and not from some children
import { ConfigGeneric, type ConfigGenericProps, type ConfigGenericState } from '@iobroker/json-config';
import { I18n } from '@iobroker/gui-components';
import { Alert, Box } from '@mui/material';

import MeshView from './shared/MeshView';
import { MeshLoader, type MeshLoaderState } from './shared/meshApi';

type NetworkMapState = ConfigGenericState & MeshLoaderState;

/**
 * Tab "Network" of the instance settings: router, switches and every device with the port or the Wi-Fi it is
 * connected to (message `network`, `src/lib/snmp/network.ts` of the adapter)
 */
export default class NetworkMap extends ConfigGeneric<ConfigGenericProps, NetworkMapState> {
    private loader: MeshLoader | null = null;

    constructor(props: ConfigGenericProps) {
        super(props);
        this.state = {
            ...this.state,
            data: null,
            loading: false,
            error: null,
        };
    }

    async componentDidMount(): Promise<void> {
        await super.componentDidMount();
        this.loader = new MeshLoader({
            socket: this.props.oContext.socket,
            instanceId: `${this.props.oContext.adapterName}.${this.props.oContext.instance}`,
            onChange: state => this.setState(state),
        });
        this.loader.start();
    }

    componentWillUnmount(): void {
        this.loader?.stop();
        this.loader = null;
        super.componentWillUnmount();
    }

    static t = (key: string, ...args: (string | number)[]): string => I18n.t(key, ...args);

    renderItem(_error: string, _disabled: boolean, _defaultValue?: unknown): React.JSX.Element {
        const warnings = this.state.error ? [] : this.state.data?.warnings || [];
        return (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {warnings.length ? (
                    <Alert severity="warning">
                        {NetworkMap.t('tnet_unreadable')}
                        {warnings.map(warning => (
                            <div key={warning}>{warning}</div>
                        ))}
                    </Alert>
                ) : null}
                <MeshView
                    data={this.state.data}
                    loading={this.state.loading}
                    error={this.state.error}
                    onRefresh={() => void this.loader?.refresh()}
                    t={NetworkMap.t}
                    themeType={this.props.oContext.themeType === 'dark' ? 'dark' : 'light'}
                    storageKey="teltonika.network"
                />
            </Box>
        );
    }
}
