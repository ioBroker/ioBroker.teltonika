/**
 * The answer of the message `help`: what the instance answers, written for an AI agent (e.g. ioBroker.pi-agent, or
 * the MCP server with `send_to`) and for script authors. Keep it in sync with `onMessage` in main.ts and the README.
 */

/** One command which `onMessage` answers; `write` = it changes something */
export interface HelpCommand {
    command: string;
    write: boolean;
}

/** The commands `onMessage` answers */
export const COMMANDS: HelpCommand[] = [
    { command: 'help', write: false },
    { command: 'presence', write: false },
    { command: 'teltonika:getDevices', write: false },
    { command: 'teltonika:getWifiClients', write: false },
    { command: 'scan', write: false },
    { command: 'network', write: false },
    { command: 'personList', write: false },
];

export const HELP = `ioBroker.teltonika: reads Teltonika routers (RUT, RUTX, RUTC, TRB ...) and TSW switches. Routers connect to the
adapter over MQTT (it is the broker), other devices are polled over SNMP. It shows which devices answer, the mobile
connection, the WAN and LAN addresses, the ports of a switch with link, speed and traffic, PoE, the digital inputs and
outputs, and which persons are at home (Wi-Fi presence). An agent can ask who is at home, list the devices and their
ports, and switch a port or its PoE by writing the states below.

Commands (sendTo teltonika.0):
- presence: the persons of the tab "Presence": {persons: [{name, id, group, present, lastArrival, lastDeparture}],
  groups: [names]}. present null = not determined yet; lastArrival / lastDeparture in ms since 1970, 0 = unknown;
  id = the channel of the person (states present, presentSince, absentSince, history ...).
- teltonika:getDevices: the devices of the instance: [{value, label}]; value = the channel of the device
  (teltonika.0.<device>), label = its id and name.
- teltonika:getWifiClients: reads the Wi-Fi stations of all SNMP devices now: {result, native: {presenceDevices}} or
  {error}. result = per device the stations with MAC address, SSID and manufacturer as text. For the settings: the
  table in native is the one of the tab "Presence" with the new stations added; nothing is saved.
- scan {range, community?, version?}: looks for Teltonika devices over SNMP in range ("192.168.1.0/24",
  "192.168.1.10-192.168.1.40" or one address): {native: {snmpDevices}} or {error}. For the settings: nothing is
  saved, but it sends SNMP requests to every address of the range.
- network: which device is connected where, read now over SNMP: {nodes: [{uid, name, mac, ip, model, role, configured,
  vendor}], links: [{from, to, type, state, interface}], warnings?} or {error: "not supported" (no SNMP device) or
  "not connected" (none answers)}. role: master (the router), slave (another router), switch, client; configured =
  the person the address belongs to; a link goes from the router, switch or access point (from) to the device (to),
  interface = the port of the switch (port4), the SSID of the Wi-Fi or LAN; state DISCONNECTED = only the ARP cache
  of the router still knows the device. name = host name, else empty.
- personList: for the settings, not for agents.

States (teltonika.0.*), written with ack false; <device> = the id of a device (teltonika:getDevices):
- <device>.ports.<port>.enabled: true / false switches the port on / off over SNMP. Writable only if a write
  community is configured for the device.
- <device>.ports.<port>.poe: true / false switches the PoE output of the port over the Web API of the device. Exists
  only with a web login configured for the device.
- Read: info.connection (the ids of the devices that answer, comma separated); <device>.alive, name (model), uptime,
  lan, wan, addresses.<interface>; a router also temperature, operator, signal, network, connection (2G ... 5G),
  over MQTT digital1, digital2, analog, pin2, pin3, pin4; <device>.ports.<port>.state, speed, duplex, rxBytes,
  txBytes, rxRate, txRate, poeActive, poePower (W); <device>.io.<name>.state; <device>.interfaces.<name>.status
  (mwan3: online, standby, notracking); presence.persons.<name>.present, presentSince, absentSince (minutes),
  lastArrival, lastDeparture, lastSeen, router, ssid; presence.present (anybody), allPresent, presentCount,
  presentNames, absentNames; presence.groups.*; presence.guests.count (stations of the guest SSIDs).

How to talk to the user:
- Name devices and ports by their names (common.name of the channel), persons by name; times in local time.
- Only on the user's explicit request and after confirmation: switching a port off (the devices behind it lose the
  network; on the uplink or the port of the ioBroker host the adapter loses the device itself), switching PoE off
  (the powered device goes off, e.g. a camera or an access point) and scan.
- MAC addresses and the stations of teltonika:getWifiClients identify people and their devices: give them only to
  the user who asked, never into a message to other people.`;
