import assert from 'node:assert/strict';
import test from 'node:test';
import { Interface, ZeroAddress } from 'ethers';
import { registryEvents } from '../scripts/discover-report-agent.mjs';
import { registrationMetadata } from '../services/registration-metadata.mjs';

test('read inline, HTTPS, and case-sensitive IPFS registration documents', async () => {
  const json = '{"name":"Aegis"}';
  const expected = JSON.parse(json);
  assert.deepEqual(await registrationMetadata('data:application/json;base64,' + Buffer.from(json).toString('base64')), expected);
  assert.deepEqual(await registrationMetadata('data:application/json;charset=utf-8,' + encodeURIComponent(json)), expected);
  const fetched = [];
  const load = async url => { fetched.push(url.href); return json; };
  assert.deepEqual(await registrationMetadata('https://example.com/agent.json', load), expected);
  const cid = 'QmYwAPJzv5CZsnAzt8auVZRnGiRAxJx4HRYb5auXv1pFvN';
  assert.deepEqual(await registrationMetadata('ipfs://' + cid + '/agent.json', load), expected);
  assert.deepEqual(fetched, ['https://example.com/agent.json', 'https://ipfs.io/ipfs/' + cid + '/agent.json']);
  await assert.rejects(registrationMetadata('https://127.0.0.1/agent.json', load), /public HTTPS/);
  await assert.rejects(registrationMetadata('https://[::1]/agent.json', load), /public HTTPS/);
  assert.equal(fetched.length, 2);
});

test('registry pagination reaches previous days and preserves explicit UTC bounds', async () => {
  const abi = new Interface(['event Registered(uint256 indexed agentId,string agentURI,address indexed owner)']);
  const log = abi.encodeEventLog('Registered', [400n, 'https://example.com/agent.json', ZeroAddress]);
  const urls = [];
  const pages = async url => {
    urls.push(new URL(url));
    return Response.json(urls.length === 1
      ? { logs: [], links: { next: url.pathname + '?order=desc&index=lt:3' } }
      : { logs: [log], links: { next: null } });
  };
  const ids = [];
  for await (const {event} of registryEvents(undefined, undefined, pages)) ids.push(event.args.agentId);
  assert.deepEqual(ids, [400n]);
  assert.deepEqual(urls[0].searchParams.getAll('timestamp'), []);
  for await (const _ of registryEvents('2026-12-06', '2026-12-05', pages)) {}
  assert.deepEqual(urls.at(-1).searchParams.getAll('timestamp'), ['gte:1796428800', 'lt:1796601600']);
  await assert.rejects(registryEvents('2026-02-30').next(), /UTC dates/);
});
