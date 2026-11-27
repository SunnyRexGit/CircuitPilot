import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalFullNetlist} from '../src/mcp/schematic-persistence.js';
const raw='PROTEL NETLIST 2.0\n[\nDESIGNATOR\nR1\nPARTTYPE\nR\nFOOTPRINT\n0805\nUnique ID\ngge1\nValue\n10k\n]\n(\nVIN\nR1-1\n)\n(\nGND\nR1-2\n)';
test('schematic persistence canonicalizes field order while preserving every field and pin',()=>{
 const reordered=raw.replace('Unique ID\ngge1\nValue\n10k','Value\n10k\nUnique ID\ngge1');
 assert.equal(canonicalFullNetlist(raw),canonicalFullNetlist(reordered));
 assert.notEqual(canonicalFullNetlist(raw),canonicalFullNetlist(raw.replace('Value\n10k','Value\n18k')));
 assert.notEqual(canonicalFullNetlist(raw),canonicalFullNetlist(raw.replace('R1-1','R1-3')));
});
