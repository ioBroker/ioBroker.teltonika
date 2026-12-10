'use strict';

const { expect } = require('chai');
const fs = require('node:fs');
const path = require('node:path');
const { COMMANDS, HELP } = require('../build/lib/help.js');

/** The commands `onMessage` of src/main.ts compares `obj.command` with */
function commandsOfMain() {
    const source = fs.readFileSync(path.join(__dirname, '../src/main.ts'), 'utf8');
    const start = source.indexOf('private async onMessage(');
    const end = source.indexOf('async unload(');
    expect(start > 0 && end > start, 'onMessage found').to.equal(true);
    return [...new Set([...source.slice(start, end).matchAll(/obj\??\.command [!=]== '([^']+)'/g)].map(m => m[1]))];
}

describe('help', () => {
    it('lists exactly the commands onMessage answers, each once', () => {
        const names = COMMANDS.map(c => c.command);
        expect(new Set(names).size).to.equal(names.length);
        expect([...names].sort()).to.deep.equal(commandsOfMain().sort());
    });

    it('says for every command whether it writes - none does, switching is done with states', () => {
        for (const { command, write } of COMMANDS) {
            expect(write, command).to.equal(false);
        }
    });

    it('describes every command and the rules for an agent', () => {
        for (const { command } of COMMANDS.filter(c => c.command !== 'help')) {
            expect(HELP, command).to.include(`- ${command}`);
        }
        expect(HELP).to.include('sendTo teltonika.0');
        expect(HELP).to.include("user's explicit request");
    });

    it('keeps the lines short', () => {
        for (const line of HELP.split('\n')) {
            expect(line.length, line).to.be.at.most(120);
        }
    });
});
