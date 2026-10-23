import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostAddresses, iceWarning, parsePortRange } from '../src/peer.js';

test('parsePortRange', () => {
  assert.deepEqual(parsePortRange('50000-50019'), [50000, 50019]);
  assert.equal(parsePortRange(''), undefined);
  assert.equal(parsePortRange(undefined), undefined);
  assert.equal(parsePortRange('50000'), undefined);
});

test('hostAddresses keeps external IPv4 only', () => {
  const interfaces = {
    lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    en0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }, { address: 'fe80::1', family: 'IPv6', internal: false }],
  };
  assert.deepEqual(hostAddresses(interfaces), ['192.168.1.20']);
  assert.deepEqual(hostAddresses({}), []);
});

test('iceWarning names the Docker Desktop VM, stays silent on a LAN address', () => {
  assert.match(iceWarning(['192.168.65.3', '172.17.0.1']), /Docker Desktop VM.*wtf debrid agent install/);
  assert.equal(iceWarning(['192.168.1.20']), null);
  assert.equal(iceWarning([]), null);
});
