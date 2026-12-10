'use strict';

const { expect } = require('chai');
const { buildTopology, formatMac, macOf, guessDeviceClass } = require('../build/lib/snmp/network.js');

/** The tables of a device as `readDeviceTables` hands them out */
function device(id, host, family, { own = [], arp = {}, fdb = {}, ports = {}, wifi = {} } = {}) {
    return {
        id,
        host,
        name: id,
        model: `${family}00`,
        family,
        ownMacs: new Set(own),
        arp: new Map(Object.entries(arp)),
        fdb: new Map(Object.entries(fdb)),
        ports: new Map(Object.entries(ports).map(([index, label]) => [index, { id: `port${index}`, label }])),
        wifi: new Map(Object.entries(wifi)),
    };
}

const ROUTER = 'aa0000000001';
const SW1 = 'aa0000000002';
const SW2 = 'aa0000000003';
const CAMERA = '0c0000000001';
const NAS = '0c0000000002';
const PHONE = '5a0000000001';
const SERVER = '0c0000000003';
const SLEEPER = '0c0000000004';
const BEHIND = ['0c0000000005', '0c0000000006'];

/**
 * Router -> SW1 (port1 up) -> SW2 at port4 of SW1 (port7 up). The camera at port2 of SW2, the NAS at port2 of SW1,
 * two devices behind an unmanaged switch at port3 of SW1, the phone in the Wi-Fi of the router, the server at a LAN
 * port of the router, and a device only the ARP cache of the router still knows.
 */
function network() {
    const router = device('router', '192.168.1.1', 'RUTC', {
        own: [ROUTER],
        arp: {
            [SW1]: '192.168.1.2',
            [SW2]: '192.168.1.3',
            [CAMERA]: '192.168.1.21',
            [NAS]: '192.168.1.22',
            [PHONE]: '192.168.1.60',
            [SERVER]: '192.168.1.129',
            [SLEEPER]: '192.168.1.70',
        },
        wifi: { [PHONE]: 'Home_5G' },
    });
    // SW1 sees everything behind the router (router, phone, server) on port1 and SW2 with the camera on port4
    const sw1 = device('sw1', '192.168.1.2', 'TSW2', {
        own: [SW1],
        fdb: {
            [ROUTER]: '1',
            [PHONE]: '1',
            [SERVER]: '1',
            [SW2]: '4',
            [CAMERA]: '4',
            [NAS]: '2',
            [BEHIND[0]]: '3',
            [BEHIND[1]]: '3',
        },
        ports: { 1: 'port1', 2: 'NAS', 3: 'port3', 4: 'port4' },
    });
    const sw2 = device('sw2', '192.168.1.3', 'TSW2', {
        own: [SW2],
        fdb: {
            [ROUTER]: '7',
            [PHONE]: '7',
            [SERVER]: '7',
            [SW1]: '7',
            [NAS]: '7',
            [BEHIND[0]]: '7',
            [BEHIND[1]]: '7',
            [CAMERA]: '2',
        },
        ports: { 2: 'Mast', 7: 'port7' },
    });
    return [router, sw1, sw2];
}

function linkTo(result, uid) {
    return result.links.find(link => link.to === uid);
}

describe('network map', () => {
    it('chains the switches by the ports that lead to the router', () => {
        const result = buildTopology(network());
        const roles = Object.fromEntries(result.nodes.filter(n => n.role !== 'client').map(n => [n.uid, n.role]));
        expect(roles).to.deep.equal({ 'dev:router': 'master', 'dev:sw1': 'switch', 'dev:sw2': 'switch' });
        expect(linkTo(result, 'dev:sw1')).to.include({ from: 'dev:router', interface: 'LAN ↔ port1' });
        expect(linkTo(result, 'dev:sw2')).to.include({ from: 'dev:sw1', interface: 'port4 ↔ port7' });
    });

    it('puts a device at the switch port with the fewest addresses, not at the port towards the next switch', () => {
        const result = buildTopology(network());
        expect(linkTo(result, `mac:${CAMERA}`)).to.include({ from: 'dev:sw2', type: 'LAN', interface: 'port2' });
        expect(linkTo(result, `mac:${NAS}`)).to.include({ from: 'dev:sw1', interface: 'port2' });
        for (const mac of BEHIND) {
            expect(linkTo(result, `mac:${mac}`)).to.include({ from: 'dev:sw1', interface: 'port3' });
        }
    });

    it('names a device alone at a port by the name the user gave the port, a host name wins', () => {
        const hostnames = new Map([['192.168.1.21', 'reolink-mast']]);
        const nodes = buildTopology(network(), { hostnames }).nodes;
        expect(nodes.find(n => n.uid === `mac:${NAS}`).name).to.equal('NAS');
        expect(nodes.find(n => n.uid === `mac:${CAMERA}`).name).to.equal('reolink-mast');
        // two devices share port3: its name would not say which one is meant
        expect(nodes.find(n => n.uid === `mac:${BEHIND[0]}`).name).to.equal('');
    });

    it('puts a Wi-Fi station at its access point with the SSID, even though the switches see it too', () => {
        const result = buildTopology(network());
        expect(linkTo(result, `mac:${PHONE}`)).to.include({ from: 'dev:router', type: 'WLAN', interface: 'Home_5G' });
    });

    it('puts a device that only the ports towards the router see at the router', () => {
        const result = buildTopology(network());
        expect(linkTo(result, `mac:${SERVER}`)).to.include({ from: 'dev:router', interface: 'LAN', state: 'CONNECTED' });
    });

    it('marks a device that no switch sees any more as disconnected', () => {
        const result = buildTopology(network());
        expect(linkTo(result, `mac:${SLEEPER}`)).to.include({ from: 'dev:router', state: 'DISCONNECTED' });
    });

    it('never lists a Teltonika device as a station, and leaves out devices that could not be read', () => {
        const devices = network();
        devices.push({ ...device('dead', '192.168.1.9', 'TSW2'), error: 'no answer over SNMP' });
        const uids = buildTopology(devices).nodes.map(node => node.uid);
        expect(uids).to.not.include.members([`mac:${ROUTER}`, `mac:${SW1}`, `mac:${SW2}`, 'dev:dead']);
    });

    it('marks the devices of the persons and shows the ones that are not there', () => {
        const persons = [{ name: 'Anna', macs: [PHONE, '5a00000000ff'] }];
        const result = buildTopology(network(), { persons });
        expect(result.nodes.find(n => n.uid === `mac:${PHONE}`).configured).to.equal('Anna');
        const away = result.nodes.find(n => n.uid === 'mac:5a00000000ff');
        expect(away).to.include({ configured: 'Anna', role: 'client', mac: '5A:00:00:00:00:FF' });
        expect(linkTo(result, 'mac:5a00000000ff')).to.equal(undefined);
    });

    it('takes the busiest port as the way up when there is no router', () => {
        const [, sw1, sw2] = network();
        const result = buildTopology([sw1, sw2]);
        expect(linkTo(result, 'dev:sw2')).to.include({ from: 'dev:sw1', interface: 'port4 ↔ port7' });
        expect(linkTo(result, 'dev:sw1')).to.equal(undefined);
        expect(linkTo(result, `mac:${CAMERA}`)).to.include({ from: 'dev:sw2', interface: 'port2' });
    });

    it('reads MAC addresses as SNMP delivers them', () => {
        expect(macOf('a1b2c3d4e5f6')).to.equal('a1b2c3d4e5f6');
        expect(macOf('A1:B2:C3:D4:E5:F6')).to.equal('a1b2c3d4e5f6');
        // six printable bytes arrive as text
        expect(macOf('ABCDEF')).to.equal('414243444546');
        expect(macOf(null)).to.equal('');
        expect(formatMac('a1b2c3d4e5f6')).to.equal('A1:B2:C3:D4:E5:F6');
    });

    it('takes a randomized address for a phone in the Wi-Fi, not at a LAN port (a virtual machine)', () => {
        const nodes = buildTopology(network()).nodes;
        expect(nodes.find(n => n.uid === `mac:${PHONE}`).deviceClass).to.equal('SMARTPHONE');
        const devices = network();
        const vm = '9e0000000001';
        devices[0].arp.set(vm, '192.168.1.130');
        devices[1].fdb.set(vm, '1');
        expect(buildTopology(devices).nodes.find(n => n.uid === `mac:${vm}`).deviceClass).to.equal(undefined);
    });

    it('guesses the kind of a device only from telling manufacturers', () => {
        expect(guessDeviceClass('Reolink Innovation Limited', false)).to.equal('CAMERA');
        expect(guessDeviceClass('Espressif Inc.', false)).to.equal('CIRCUIT_BOARD');
        expect(guessDeviceClass(undefined, true)).to.equal('SMARTPHONE');
        expect(guessDeviceClass('Intel Corporate', false)).to.equal(undefined);
    });
});
