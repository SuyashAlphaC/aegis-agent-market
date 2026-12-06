import { lookup } from 'node:dns';
import { get } from 'node:https';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

const maxBytes = 256 * 1024;

function publicAddress(address) {
  const parsed = ipaddr.process(address);
  return parsed.range() === 'unicast' &&
    (parsed.kind() === 'ipv4' || parsed.match(ipaddr.parse('2000::'), 3));
}

function publicUrl(url) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || url.username || url.password ||
      (isIP(host) && !publicAddress(host))) throw Error('Expected a public HTTPS registration URL');
  return url;
}

// Filter the addresses handed to the actual socket, including on redirects.
// A separate preflight lookup would allow DNS to change before the connection.
function lookupPublic(host, options, callback) {
  lookup(host, { family: options.family, all: true }, (error, records) => {
    if (error) return callback(error);
    const usable = records.filter(record => publicAddress(record.address));
    if (!usable.length) return callback(Error('No public address for registration host'));
    if (options.all) return callback(null, usable);
    callback(null, usable[0].address, usable[0].family);
  });
}

async function readHttps(url) {
  const signal = AbortSignal.timeout(5000);
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await new Promise((resolve, reject) => {
      get(publicUrl(url), { lookup: lookupPublic, agent: false, signal, headers: { accept: 'application/json' } }, resolve)
        .once('error', reject);
    });
    if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
      response.destroy();
      url = new URL(response.headers.location, url);
      continue;
    }
    if (response.statusCode !== 200) {
      response.destroy();
      throw Error('Registration HTTP ' + response.statusCode);
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > maxBytes) throw Error('Registration exceeds size limit');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  throw Error('Too many registration redirects');
}

export async function registrationMetadata(uri, load = readHttps) {
  const inline = /^data:application\/json(?:;charset=utf-8)?(;base64)?,/i.exec(uri);
  let json;
  if (inline) {
    const payload = uri.slice(inline[0].length);
    if (payload.length > maxBytes * 3) throw Error('Registration exceeds size limit');
    json = inline[1] ? Buffer.from(payload, 'base64').toString('utf8') : decodeURIComponent(payload);
  } else {
    let url;
    if (uri.startsWith('https://')) url = new URL(uri);
    else {
      const ipfs = /^ipfs:\/\/(?:ipfs\/)?([A-Za-z0-9]+)(\/[^?#]*)?$/.exec(uri);
      if (!ipfs) return null;
      url = new URL('/ipfs/' + ipfs[1] + (ipfs[2] ?? ''), 'https://ipfs.io');
      if (!url.pathname.startsWith('/ipfs/' + ipfs[1] + '/') && url.pathname !== '/ipfs/' + ipfs[1])
        throw Error('Invalid IPFS registration path');
    }
    json = await load(publicUrl(url));
  }
  if (Buffer.byteLength(json) > maxBytes) throw Error('Registration exceeds size limit');
  return JSON.parse(json);
}
