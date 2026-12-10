import { Resolver } from 'node:dns/promises';
import SnmpClient, { isTimeout, type SnmpTarget, type SnmpValue } from './client';
import { FAMILY_OIDS } from './oids.generated';
import { clientsWithSsid, uniqueRowNames, walkColumn } from './poller';
import { FW_VERSION, PRODUCT_CODE } from './scan';
import { lookupVendor } from '../oui';
import { normalizeMac } from '../presence';

/**
 * The network map of the admin tab "Network": which device is connected where, put together from what the
 * Teltonika devices know about their neighbours. LLDP is not needed - the TSW switches do not report it over SNMP.
 *
 * - The ARP table of a router (MIB-II) names the stations of the LAN with their IP address.
 * - The forwarding table of a switch (BRIDGE-MIB) says behind which port a MAC address was seen.
 * - The association list of an access point (Teltonika MIB) names its Wi-Fi stations with their SSID.
 *
 * A station hangs at the switch port that sees the fewest addresses among all ports that see it, leaving out the
 * port of every switch that leads to the router: a port with one address has the device itself behind it, one with
 * many an unmanaged switch or the next switch. A station that only shows up on the ports towards the router sits at
 * the router itself (or behind something that does not report). Switches are placed the same way, so a chain
 * router -> switch -> switch comes out right.
 *
 * The answer has the shape of the mesh topology of ioBroker.tr-064, whose view the admin tab uses.
 */

/** `ifDescr` */
const IF_DESCR = '1.3.6.1.2.1.2.2.1.2';
/** `ifPhysAddress`: the own MAC addresses of a device */
const IF_PHYS = '1.3.6.1.2.1.2.2.1.6';
/** `ipAdEntIfIndex`, indexed by the address */
const IP_AD_IF_INDEX = '1.3.6.1.2.1.4.20.1.2';
/** `ipAdEntNetMask`, indexed by the address */
const IP_AD_NET_MASK = '1.3.6.1.2.1.4.20.1.3';
/** `ipNetToMediaPhysAddress`, indexed by `<ifIndex>.<a>.<b>.<c>.<d>` */
const ARP_MAC = '1.3.6.1.2.1.4.22.1.2';
/** `ipNetToMediaType`: 2 = invalid */
const ARP_TYPE = '1.3.6.1.2.1.4.22.1.4';
/** `dot1dTpFdbPort`, indexed by the six bytes of the MAC address */
const FDB_PORT = '1.3.6.1.2.1.17.4.3.1.2';
/** `dot1dTpFdbStatus`: 3 = learned, 4 = an address of the switch itself */
const FDB_STATUS = '1.3.6.1.2.1.17.4.3.1.3';

/** Per name. The router answers from its lease table at once, or not at all. */
const DNS_TIMEOUT = 2000;
/** A known name is asked again after 10 minutes, an unknown one after 2 */
const NAME_TTL = 10 * 60_000;
const NO_NAME_TTL = 2 * 60_000;

export type NetworkRole = 'master' | 'slave' | 'switch' | 'client';

/** A device of the map, the `MeshNodeInfo` of tr-064 */
export interface NetworkNode {
    uid: string;
    /** Host name, the name of a Teltonika device, or of the switch port the device is alone at */
    name: string;
    /** `AA:BB:CC:DD:EE:FF` */
    mac: string;
    ip?: string;
    /** Product code of a Teltonika device */
    model?: string;
    role: NetworkRole;
    /** Name of the person of the tab "Presence" this address belongs to */
    configured?: string;
    vendor?: string;
    /** A randomized (locally administered) address, which belongs to no manufacturer */
    randomMac?: boolean;
    /** Kind of the device for the symbol: `ROUTER`, `NETWORK_SWITCH`, `CAMERA`, `SMARTPHONE` ... */
    deviceClass?: string;
}

/** Connection between two nodes, `from` is the side towards the router */
export interface NetworkLink {
    from: string;
    to: string;
    type: 'LAN' | 'WLAN';
    state: 'CONNECTED' | 'DISCONNECTED';
    /** The port of the switch (`port4`), the SSID of the Wi-Fi, or `LAN` */
    interface: string;
}

/** Answer of the message `network` */
export interface NetworkResponse {
    /** `not supported` (no SNMP device configured), `not connected` (none answers) or an error text */
    error?: string;
    ts?: number;
    nodes: NetworkNode[];
    links: NetworkLink[];
    /** Devices that could not be read, `<host>: <reason>` */
    warnings?: string[];
}

/** What one device knows about the network */
export interface DeviceTables {
    /** ID of the device (its serial number), the host until the poller identified it */
    id: string;
    host: string;
    /** Name of the device: the name of its channel, else the product code */
    name: string;
    /** Product code, e.g. `TSW202` */
    model: string;
    /** Family of the firmware, e.g. `TSW2`, `RUTC` */
    family: string;
    /** Own MAC addresses, normalized (12 hex digits) */
    ownMacs: Set<string>;
    /** Stations of the LAN: MAC -> IPv4 */
    arp: Map<string, string>;
    /** Switch: MAC -> bridge port, only learned addresses */
    fdb: Map<string, string>;
    /** Switch: bridge port -> the port, `id` as the state of the port, `label` its name */
    ports: Map<string, { id: string; label: string }>;
    /** Access point: MAC -> SSID */
    wifi: Map<string, string | null>;
    /** Why the device delivered nothing */
    error?: string;
}

export interface TopologyOptions {
    /** The persons of the tab "Presence" with their addresses (normalized) */
    persons?: { name: string; macs: string[] }[];
    /** IPv4 -> host name */
    hostnames?: Map<string, string>;
}

/** A MAC address from a varbind: six bytes arrive as hex, or as text when all of them are printable */
export function macOf(value: SnmpValue | undefined): string {
    if (!value) {
        return '';
    }
    return normalizeMac(value.length === 6 ? Buffer.from(value, 'latin1').toString('hex') : value);
}

/** `a1b2c3d4e5f6` -> `A1:B2:C3:D4:E5:F6` */
export function formatMac(mac: string): string {
    return (mac.toUpperCase().match(/../g) || []).join(':');
}

/** A broadcast or multicast address, or none at all */
function isGroupMac(mac: string): boolean {
    return mac === '000000000000' || (parseInt(mac.slice(0, 2), 16) & 0x01) !== 0;
}

function ipToNumber(ip: string): number {
    return ip.split('.').reduce((sum, part) => sum * 256 + (parseInt(part, 10) & 255), 0);
}

function isPrivate(ip: string): boolean {
    const [a, b] = ip.split('.').map(part => parseInt(part, 10));
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** An optional table: a device that does not know it answers with nothing, or with an error */
async function optional(client: SnmpClient, oid: string): Promise<Map<string, string>> {
    try {
        return await walkColumn(client, oid);
    } catch (error) {
        if (isTimeout(error)) {
            throw error;
        }
        return new Map();
    }
}

/**
 * The ARP entries of the LAN. On OpenWrt the LAN is a bridge (`br-lan` on a router, `br0.1` on a TSW), the
 * WAN and the mobile interface are not - their neighbours (the gateway of the provider) are no part of the map.
 * A device without a bridge keeps the entries in the private networks of its own addresses.
 */
async function readLanArp(client: SnmpClient, ifNames: Map<string, string>): Promise<Map<string, string>> {
    const bridges = new Set([...ifNames].filter(([, name]) => /^br/i.test(name)).map(([index]) => index));
    const nets: { net: number; mask: number }[] = [];
    if (!bridges.size) {
        const masks = await optional(client, IP_AD_NET_MASK);
        for (const ip of (await optional(client, IP_AD_IF_INDEX)).keys()) {
            const mask = ipToNumber(masks.get(ip) || '255.255.255.255');
            // a /32 (mobile interface) has no neighbours
            if (isPrivate(ip) && mask !== 0xffffffff) {
                nets.push({ net: ipToNumber(ip) & mask, mask });
            }
        }
    }

    const types = await optional(client, ARP_TYPE);
    const result = new Map<string, string>();
    for (const [index, value] of await optional(client, ARP_MAC)) {
        const parts = index.split('.');
        if (parts.length !== 5 || types.get(index) === '2') {
            continue;
        }
        const mac = macOf(value);
        const ip = parts.slice(1).join('.');
        if (!mac || isGroupMac(mac)) {
            continue;
        }
        const lan = bridges.size
            ? bridges.has(parts[0])
            : nets.some(({ net, mask }) => (ipToNumber(ip) & mask) >>> 0 === net >>> 0);
        if (lan) {
            result.set(mac, ip);
        }
    }
    return result;
}

/**
 * Read what one device knows about the network. Never throws: a silent device is reported in `error`.
 *
 * @param target the SNMP access of the device, with the community decrypted
 */
export async function readDeviceTables(target: SnmpTarget): Promise<DeviceTables> {
    const tables: DeviceTables = {
        id: target.host,
        host: target.host,
        name: target.host,
        model: '',
        family: '',
        ownMacs: new Set(),
        arp: new Map(),
        fdb: new Map(),
        ports: new Map(),
        wifi: new Map(),
    };
    const client = new SnmpClient({ ...target });
    try {
        const info = await client.get([FW_VERSION, PRODUCT_CODE]);
        const fwVersion = info.get(FW_VERSION) || '';
        if (!fwVersion) {
            throw new Error('no Teltonika device answered');
        }
        tables.model = info.get(PRODUCT_CODE) || '';
        tables.name = tables.model || target.host;
        tables.family = fwVersion.split('_R_')[0];
        const oids = FAMILY_OIDS[tables.family];

        const ifNames = await optional(client, IF_DESCR);
        for (const value of (await optional(client, IF_PHYS)).values()) {
            const mac = macOf(value);
            if (mac && !isGroupMac(mac)) {
                tables.ownMacs.add(mac);
            }
        }
        tables.arp = await readLanArp(client, ifNames);

        const status = await optional(client, FDB_STATUS);
        for (const [index, port] of await optional(client, FDB_PORT)) {
            const bytes = index.split('.').map(part => parseInt(part, 10));
            if (bytes.length !== 6 || bytes.some(byte => isNaN(byte) || byte > 255)) {
                continue;
            }
            const mac = bytes.map(byte => byte.toString(16).padStart(2, '0')).join('');
            const state = status.get(index);
            if (state === '4') {
                tables.ownMacs.add(mac);
            } else if ((!state || state === '3') && port !== '0' && !isGroupMac(mac)) {
                tables.fdb.set(mac, port);
            }
        }

        // The bridge port of a TSW is the row of its port table: 1..8 = port1..port8, 9..10 = sfp1..sfp2
        const portTable = oids?.tables.portTable;
        if (tables.fdb.size && portTable) {
            for (const [index, id] of uniqueRowNames(await optional(client, portTable.rowName))) {
                tables.ports.set(index, { id, label: id });
            }
        }

        const clientTable = oids?.tables.wIfaceClientTable;
        if (clientTable) {
            const macs = await optional(client, clientTable.rowName);
            const ifaceColumn = clientTable.columns.ssidIndex;
            const ifaces = ifaceColumn ? await optional(client, ifaceColumn) : new Map<string, string>();
            const wIface = oids.tables.wIfaceTable;
            const ssids = wIface ? await optional(client, wIface.rowName) : new Map<string, string>();
            for (const station of clientsWithSsid(macs, ifaces, ssids)) {
                const mac = normalizeMac(station.mac);
                if (mac) {
                    tables.wifi.set(mac, station.ssid);
                }
            }
        }
    } catch (error) {
        tables.error = isTimeout(error)
            ? 'no answer over SNMP'
            : error instanceof Error
              ? error.message
              : String(error);
    } finally {
        client.close();
    }
    return tables;
}

/** Host names of IPv4 addresses from the DNS server of the router, which knows the names of its DHCP leases */
export class HostNames {
    private readonly cache = new Map<string, { name?: string; ts: number }>();

    /**
     * @param ips the addresses to name
     * @param servers the DNS servers to ask (the routers); empty = the resolver of the system
     */
    async resolve(ips: string[], servers: string[]): Promise<Map<string, string>> {
        const now = Date.now();
        const resolver = new Resolver({ timeout: DNS_TIMEOUT, tries: 1 });
        if (servers.length) {
            resolver.setServers(servers);
        }
        const result = new Map<string, string>();
        await Promise.all(
            [...new Set(ips)].map(async ip => {
                let entry = this.cache.get(ip);
                if (!entry || now - entry.ts > (entry.name ? NAME_TTL : NO_NAME_TTL)) {
                    let name: string | undefined;
                    try {
                        // `Duschlicht.lan` -> `Duschlicht`: the domain is the same for every station
                        name = (await resolver.reverse(ip))[0]?.split('.')[0] || undefined;
                    } catch {
                        name = undefined;
                    }
                    entry = { name, ts: now };
                    this.cache.set(ip, entry);
                }
                if (entry.name) {
                    result.set(ip, entry.name);
                }
            }),
        );
        return result;
    }
}

/**
 * Kind of a device for its symbol, guessed from the manufacturer. Only where the manufacturer makes nearly
 * nothing else; a randomized address is nearly always a phone, tablet or laptop.
 */
export function guessDeviceClass(vendor: string | undefined, randomMac: boolean): string | undefined {
    const name = (vendor || '').toLowerCase();
    if (/reolink|hikvision|dahua|axis comm|mobotix|foscam|amcrest|annke/.test(name)) {
        return 'CAMERA';
    }
    if (/espressif|shelly|tuya|allterco|sonoff|itead|raspberry/.test(name)) {
        return 'CIRCUIT_BOARD';
    }
    if (/sonos|bose|denon|yamaha/.test(name)) {
        return 'SPEAKER';
    }
    if (/brother|canon|epson|lexmark|kyocera|hewlett|^hp /.test(name)) {
        return 'PRINTER';
    }
    if (/synology|qnap|western digital/.test(name)) {
        return 'STORAGE';
    }
    if (/teltonika|ubiquiti|tp-link|mikrotik|netgear|avm/.test(name)) {
        return 'ROUTER';
    }
    if (randomMac) {
        return 'SMARTPHONE';
    }
    return undefined;
}

function isSwitch(device: DeviceTables): boolean {
    return device.fdb.size > 0 || /^TSW/i.test(device.family);
}

function deviceUid(device: DeviceTables): string {
    return `dev:${device.id}`;
}

/**
 * Put the tables of all devices together to nodes and links.
 *
 * @param devices what every device knows; the ones with `error` are left out
 * @param options persons and host names
 */
export function buildTopology(
    devices: DeviceTables[],
    options: TopologyOptions = {},
): { nodes: NetworkNode[]; links: NetworkLink[] } {
    const nodes: NetworkNode[] = [];
    const links: NetworkLink[] = [];
    const ok = devices.filter(device => !device.error);
    const switches = ok.filter(isSwitch);
    // The router of the LAN: the one that knows the most stations
    const root = ok.filter(device => !isSwitch(device)).sort((a, b) => b.arp.size - a.arp.size)[0];

    const infraMacs = new Set<string>();
    ok.forEach(device => device.ownMacs.forEach(mac => infraMacs.add(mac)));

    // addresses per port, and the port of every switch that leads to the router
    const counts = new Map<DeviceTables, Map<string, number>>();
    const upstream = new Map<DeviceTables, string | undefined>();
    for (const sw of switches) {
        const perPort = new Map<string, number>();
        sw.fdb.forEach(port => perPort.set(port, (perPort.get(port) || 0) + 1));
        counts.set(sw, perPort);
        let up: string | undefined;
        if (root) {
            for (const mac of root.ownMacs) {
                up = sw.fdb.get(mac);
                if (up) {
                    break;
                }
            }
        }
        // without the router: the busiest port leads to the rest of the network
        up ??= [...perPort].sort((a, b) => b[1] - a[1])[0]?.[0];
        upstream.set(sw, up);
    }

    /** The switch port a device with these addresses hangs at, see above */
    const attach = (
        macs: Iterable<string>,
        self?: DeviceTables,
    ): { sw: DeviceTables; port: string; count: number } | undefined => {
        let best: { sw: DeviceTables; port: string; count: number } | undefined;
        for (const sw of switches) {
            if (sw === self) {
                continue;
            }
            for (const mac of macs) {
                const port = sw.fdb.get(mac);
                if (!port || port === upstream.get(sw)) {
                    continue;
                }
                const count = counts.get(sw)?.get(port) || 0;
                if (!best || count < best.count) {
                    best = { sw, port, count };
                }
            }
        }
        return best;
    };
    const portOf = (sw: DeviceTables, port: string | undefined): { id: string; label: string } | undefined =>
        port ? sw.ports.get(port) || { id: `port${port}`, label: `port${port}` } : undefined;

    // the IP address of each station, the router's view first
    const ipOf = new Map<string, string>();
    for (const device of root ? [root, ...ok] : ok) {
        device.arp.forEach((ip, mac) => !ipOf.has(mac) && ipOf.set(mac, ip));
    }
    const hostOf = new Map(ok.map(device => [device.host, device]));

    // the infrastructure
    for (const device of ok) {
        // the address the others know the device by
        const known = [...ipOf].find(([mac, ip]) => ip === device.host && device.ownMacs.has(mac))?.[0];
        const mac = known || [...device.ownMacs][0] || '';
        nodes.push({
            uid: deviceUid(device),
            name: device.name,
            mac: formatMac(mac),
            ip: device.host,
            model: device.model,
            role: device === root ? 'master' : isSwitch(device) ? 'switch' : 'slave',
            vendor: 'Teltonika',
            deviceClass: isSwitch(device) ? 'NETWORK_SWITCH' : 'ROUTER',
        });
        if (device === root) {
            continue;
        }
        const own = portOf(device, isSwitch(device) ? upstream.get(device) : undefined)?.id;
        const at = attach(device.ownMacs, device);
        if (at) {
            const port = portOf(at.sw, at.port)!.id;
            links.push({
                from: deviceUid(at.sw),
                to: deviceUid(device),
                type: 'LAN',
                state: 'CONNECTED',
                interface: own ? `${port} ↔ ${own}` : port,
            });
        } else if (root) {
            links.push({
                from: deviceUid(root),
                to: deviceUid(device),
                type: 'LAN',
                state: 'CONNECTED',
                interface: own ? `LAN ↔ ${own}` : 'LAN',
            });
        }
    }

    // the stations
    const personOf = new Map<string, string>();
    for (const person of options.persons || []) {
        person.macs.forEach(mac => !personOf.has(mac) && personOf.set(mac, person.name));
    }
    const stations = new Set<string>();
    for (const device of ok) {
        device.arp.forEach((_ip, mac) => stations.add(mac));
        device.fdb.forEach((_port, mac) => stations.add(mac));
        device.wifi.forEach((_ssid, mac) => stations.add(mac));
    }
    /** `mobile`: a randomized address here is a phone or a tablet, not a virtual machine at a LAN port */
    const describe = (mac: string, name: string, mobile: boolean): NetworkNode => {
        const { vendor, random } = lookupVendor(mac);
        const ip = ipOf.get(mac);
        return {
            uid: `mac:${mac}`,
            name,
            mac: formatMac(mac),
            ip,
            role: 'client',
            configured: personOf.get(mac),
            vendor,
            randomMac: !!random,
            deviceClass: guessDeviceClass(vendor, !!random && mobile),
        };
    };

    for (const mac of stations) {
        if (infraMacs.has(mac)) {
            continue;
        }
        const ip = ipOf.get(mac);
        // the address of a Teltonika device that was not read, e.g. one without SNMP
        if (ip && hostOf.has(ip)) {
            continue;
        }
        const hostname = (ip && options.hostnames?.get(ip)) || '';
        const ap = ok.find(device => device.wifi.has(mac));
        if (ap) {
            nodes.push(describe(mac, hostname, true));
            links.push({
                from: deviceUid(ap),
                to: `mac:${mac}`,
                type: 'WLAN',
                state: 'CONNECTED',
                interface: ap.wifi.get(mac) || 'Wi-Fi',
            });
            continue;
        }
        const at = attach([mac]);
        if (at) {
            const port = portOf(at.sw, at.port)!;
            // alone at a port the user named in the switch: that name says what it is
            const portName = at.count === 1 && port.label !== port.id ? port.label : '';
            nodes.push(describe(mac, hostname || portName, false));
            links.push({
                from: deviceUid(at.sw),
                to: `mac:${mac}`,
                type: 'LAN',
                state: 'CONNECTED',
                interface: port.id,
            });
            continue;
        }
        // Every active station shows up in the forwarding table of every switch within the 5 minutes it keeps an
        // address, through its broadcasts. One that only the ARP cache of the router still names is gone - with a
        // randomized address mostly a phone that left the Wi-Fi.
        const active = !switches.length || switches.some(sw => sw.fdb.has(mac));
        nodes.push(describe(mac, hostname, !active));
        if (root) {
            links.push({
                from: deviceUid(root),
                to: `mac:${mac}`,
                type: 'LAN',
                state: active ? 'CONNECTED' : 'DISCONNECTED',
                interface: 'LAN',
            });
        }
    }

    // a device of a person that is not there: its absence is the interesting information
    for (const mac of personOf.keys()) {
        if (!stations.has(mac) && !infraMacs.has(mac)) {
            nodes.push(describe(mac, '', true));
        }
    }

    return { nodes, links };
}
