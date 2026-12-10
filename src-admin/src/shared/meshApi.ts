/**
 * Reads the network map from a running teltonika instance (message `network`).
 *
 * - `fetchMesh()` - one request, never throws
 * - `MeshLoader`  - periodic refresh for class components (`start()` / `stop()`)
 */
import type { MeshResponse } from './types';

/** The part of the admin socket (`AdminConnection`) which is used here */
export interface MeshSocket {
    getState(id: string): Promise<{ val: unknown } | null | undefined>;
    sendTo(instance: string, command: string, data?: unknown): Promise<unknown>;
}

/** Error codes in `MeshResponse.error`, any other text is an error message */
export const MESH_ERROR_NOT_ALIVE = 'not alive';
/** None of the SNMP devices answers */
export const MESH_ERROR_NOT_CONNECTED = 'not connected';
/** No SNMP device is configured */
export const MESH_ERROR_NOT_SUPPORTED = 'not supported';
export const MESH_ERROR_TIMEOUT = 'timeout';

/** Seconds between two refreshes of `MeshLoader` */
export const MESH_REFRESH_INTERVAL = 30;

/**
 * Asks the instance for the network map.
 *
 * @param socket the connection of the host
 * @param instanceId e.g. `teltonika.0`
 * @param timeoutMs how long to wait for the answer; the adapter asks every device over SNMP
 */
export async function fetchMesh(socket: MeshSocket, instanceId: string, timeoutMs = 30_000): Promise<MeshResponse> {
    try {
        const alive = await socket.getState(`system.adapter.${instanceId}.alive`);
        if (!alive?.val) {
            return { error: MESH_ERROR_NOT_ALIVE, nodes: [], links: [] };
        }

        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<typeof MESH_ERROR_TIMEOUT>(resolve => {
            timer = setTimeout(() => resolve(MESH_ERROR_TIMEOUT), timeoutMs);
        });
        const request = socket.sendTo(instanceId, 'network', {}) as Promise<MeshResponse | null>;
        const answer = await Promise.race([request, timeout]);
        clearTimeout(timer);

        if (answer === MESH_ERROR_TIMEOUT || !answer || typeof answer !== 'object') {
            return { error: MESH_ERROR_TIMEOUT, nodes: [], links: [] };
        }
        return {
            error: answer.error,
            ts: answer.ts,
            nodes: Array.isArray(answer.nodes) ? answer.nodes : [],
            links: Array.isArray(answer.links) ? answer.links : [],
            warnings: Array.isArray(answer.warnings) ? answer.warnings : undefined,
        };
    } catch (e) {
        return { error: (e as Error)?.message || String(e), nodes: [], links: [] };
    }
}

export interface MeshLoaderState {
    data: MeshResponse | null;
    loading: boolean;
    error: string | null;
}

export interface MeshLoaderOptions {
    socket: MeshSocket;
    instanceId: string;
    /** Seconds between two refreshes, 0 = only on `refresh()` */
    interval?: number;
    timeout?: number;
    onChange: (state: MeshLoaderState) => void;
}

/** Reads the map now and then every `interval` seconds; the last good answer stays while a refresh fails */
export class MeshLoader {
    private readonly options: MeshLoaderOptions;

    private timer: ReturnType<typeof setInterval> | null = null;

    private running = false;

    private stopped = true;

    private current: MeshLoaderState = { data: null, loading: false, error: null };

    constructor(options: MeshLoaderOptions) {
        this.options = options;
    }

    get state(): MeshLoaderState {
        return this.current;
    }

    start(): void {
        this.stop();
        this.stopped = false;
        void this.refresh();
        const interval = this.options.interval ?? MESH_REFRESH_INTERVAL;
        if (interval > 0) {
            this.timer = setInterval(() => void this.refresh(), interval * 1000);
        }
    }

    stop(): void {
        this.stopped = true;
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    async refresh(): Promise<void> {
        if (this.running || this.stopped) {
            return;
        }
        this.running = true;
        this.update({ loading: true });

        const response = await fetchMesh(this.options.socket, this.options.instanceId, this.options.timeout);
        this.running = false;
        if (this.stopped) {
            return;
        }
        if (!response.error) {
            this.update({ data: response, loading: false, error: null });
        } else if (response.error === MESH_ERROR_NOT_ALIVE) {
            this.update({ data: null, loading: false, error: response.error });
        } else {
            this.update({ loading: false, error: response.error });
        }
    }

    private update(changed: Partial<MeshLoaderState>): void {
        this.current = { ...this.current, ...changed };
        this.options.onChange(this.current);
    }
}
