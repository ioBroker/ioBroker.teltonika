/**
 * Answer of the message `network` of the adapter (`NetworkResponse` of `src/lib/snmp/network.ts`).
 *
 * The view is the one of the mesh topology of ioBroker.tr-064, hence the names.
 */
export interface MeshResponse {
    /** `not connected`, `not supported` or another error text */
    error?: string;
    ts?: number;
    nodes: MeshNodeInfo[];
    links: MeshLinkInfo[];
    /** A device can be renamed - never with Teltonika, the view keeps the option of tr-064 */
    canRename?: boolean;
    /** Devices that could not be read, `<host>: <reason>` */
    warnings?: string[];
}

export type MeshRole = 'master' | 'slave' | 'switch' | 'client';

/** Node of the mesh topology */
export interface MeshNodeInfo {
    uid: string;
    name: string;
    mac: string;
    ip?: string;
    model?: string;
    role: MeshRole;
    /** Name of the person of the tab "Presence" this address belongs to */
    configured?: string;
    /** Manufacturer: the owner of the first bytes of the MAC address (`src/lib/oui.ts` of the adapter) */
    vendor?: string;
    /** A randomized (locally administered) MAC address, which belongs to no manufacturer */
    randomMac?: boolean;
    /** WLAN: how the box rates the signal of the uplink of this device (`client_position`) */
    position?: 'too_close' | 'too_far' | 'ok';
    /** Kind of the device for its symbol, guessed by the adapter: `ROUTER`, `CAMERA`, `SMARTPHONE`, ... */
    deviceClass?: string;
}

/** Connection between two nodes of the mesh topology */
export interface MeshLinkInfo {
    /** The access point or upstream side */
    from: string;
    to: string;
    /** `WLAN`, `LAN`, ... */
    type: string;
    /** `CONNECTED` or `DISCONNECTED` */
    state: string;
    /** On the `from` side: the port of a switch (`port4`), the SSID of the Wi-Fi, or `LAN` */
    interface: string;
    band?: '2.4' | '5' | '6';
    /** Data rates in kbit/s, seen from the device (`to`): `down` is `from` -> `to` */
    curDown?: number;
    curUp?: number;
    maxDown?: number;
    maxUp?: number;
    /** WLAN: signal strength in dBm, measured at the access point (`from`) and at the device (`to`) */
    rcpiFrom?: number;
    rcpiTo?: number;
    /** WLAN: signal to noise in dB, measured at the same two sides */
    rsniFrom?: number;
    rsniTo?: number;
    /** `last_connected` of the box as a UNIX time stamp in milliseconds */
    lastConnected?: number;
}
