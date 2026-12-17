/**
 * Small S3-compatible client for the weekly off-site copy.
 * Path-style requests work with Cloudflare R2 and Backblaze B2.
 * The secret access key is used only to sign. It is not written into the URL.
 */
import { createHash, createHmac } from 'node:crypto';

const EMPTY_PAYLOAD_HASH = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export function sha256Hex(body) {
  return createHash('sha256').update(body).digest('hex');
}

export function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => (
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  ));
}

export function encodeKey(key) {
  return key.split('/').map((part) => encodeRfc3986(part)).join('/');
}

function hmac(key, data) {
  return createHmac('sha256', key).update(data).digest();
}

export function amzDate(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return [
    String(date.getUTCFullYear()),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    'T',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
    'Z',
  ].join('');
}

function canonicalHeaderValue(value) {
  return String(value).trim().replace(/\s+/g, ' ');
}

export function signV4({
  method,
  canonicalUri,
  canonicalQuery = '',
  headers,
  payloadHash,
  accessKeyId,
  secretAccessKey,
  region,
  amzDate: dateStampFull,
}) {
  const signedHeaderNames = Object.keys(headers).map((name) => name.toLowerCase()).sort();
  const lower = {};
  for (const [name, value] of Object.entries(headers)) {
    lower[name.toLowerCase()] = canonicalHeaderValue(value);
  }
  const canonicalHeaders = signedHeaderNames.map((name) => `${name}:${lower[name]}\n`).join('');
  const signedHeaders = signedHeaderNames.join(';');
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const dateStamp = dateStampFull.slice(0, 8);
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    dateStampFull,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, dateStamp), region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { authorization, canonicalRequest, signature, signedHeaders };
}

function canonicalQuery(params) {
  return Object.keys(params).sort().map((key) => (
    `${encodeRfc3986(key)}=${encodeRfc3986(params[key])}`
  )).join('&');
}

function assertSafeKey(key) {
  if (typeof key !== 'string' || key.length === 0) {
    throw new Error('Refusing an empty object key.');
  }
  const parts = key.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    throw new Error('Refusing an object key with an empty or parent path segment.');
  }
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function decodeXml(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function xmlBlocks(xml, tag) {
  const matches = xml.match(new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`, 'g')) || [];
  return matches;
}

export function parseListObjects(xml) {
  const contents = xmlBlocks(xml, 'Contents').map((block) => {
    const key = (block.match(/<Key>([\s\S]*?)<\/Key>/) || [])[1];
    const size = (block.match(/<Size>(\d+)<\/Size>/) || [])[1];
    if (!key) return null;
    return { key: decodeXml(key), size: Number(size || 0) };
  }).filter(Boolean);
  const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
  const token = (xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/) || [])[1] || '';
  return {
    contents,
    truncated,
    nextToken: token ? decodeXml(token) : '',
  };
}

export function createS3Client({
  endpoint,
  region,
  bucket,
  accessKeyId,
  secretAccessKey,
  forcePathStyle = true,
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  maxKeys = 1000,
  redact = (text) => text,
} = {}) {
  const endpointUrl = new URL(endpoint);
  const hostName = endpointUrl.host;

  function fail(message) {
    throw new Error(redact(message));
  }

  function targetFor(key, queryParams) {
    if (key) assertSafeKey(key);
    const query = queryParams ? canonicalQuery(queryParams) : '';
    if (forcePathStyle) {
      const pathName = key ? `/${encodeRfc3986(bucket)}/${encodeKey(key)}` : `/${encodeRfc3986(bucket)}`;
      return {
        url: `${endpointUrl.origin}${pathName}${query ? `?${query}` : ''}`,
        canonicalUri: pathName,
        canonicalQuery: query,
        host: hostName,
      };
    }
    const pathName = key ? `/${encodeKey(key)}` : '/';
    const virtualHost = `${bucket}.${hostName}`;
    return {
      url: `${endpointUrl.protocol}//${virtualHost}${pathName}${query ? `?${query}` : ''}`,
      canonicalUri: pathName,
      canonicalQuery: query,
      host: virtualHost,
    };
  }

  async function signedFetch({ method, key = '', query, headers = {}, body = Buffer.alloc(0) }) {
    const stamp = amzDate(now());
    const payload = Buffer.isBuffer(body) ? body : Buffer.from(body);
    const payloadHash = payload.length === 0 ? EMPTY_PAYLOAD_HASH : sha256Hex(payload);
    const target = targetFor(key, query);
    const headerMap = {
      host: target.host,
      'x-amz-date': stamp,
      'x-amz-content-sha256': payloadHash,
      ...headers,
    };
    const signed = signV4({
      method,
      canonicalUri: target.canonicalUri,
      canonicalQuery: target.canonicalQuery,
      headers: headerMap,
      payloadHash,
      accessKeyId,
      secretAccessKey,
      region,
      amzDate: stamp,
    });
    let response;
    try {
      response = await fetchImpl(target.url, {
        method,
        redirect: 'manual',
        headers: {
          ...headerMap,
          authorization: signed.authorization,
        },
        body: payload.length ? payload : undefined,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'request failed';
      fail(`S3 ${method} failed: ${message}`);
    }
    if (response.status >= 300 && response.status < 400) {
      fail(`S3 ${method} refused a redirect (${response.status}).`);
    }
    return response;
  }

  async function readError(response, method, key) {
    const text = typeof response.text === 'function' ? await response.text() : '';
    fail(`S3 ${method} ${key} failed (${response.status}): ${text}`);
  }

  return {
    async putObject({ key, body, contentType = 'application/octet-stream' }) {
      assertSafeKey(key);
      const payload = Buffer.isBuffer(body) ? body : Buffer.from(body);
      const response = await signedFetch({
        method: 'PUT',
        key,
        headers: { 'content-type': contentType },
        body: payload,
      });
      if (!response.ok) await readError(response, 'PUT', key);
    },

    async getObject({ key }) {
      assertSafeKey(key);
      const response = await signedFetch({ method: 'GET', key });
      if (!response.ok) await readError(response, 'GET', key);
      return Buffer.from(await response.arrayBuffer());
    },

    async copyObject({ sourceKey, key }) {
      assertSafeKey(sourceKey);
      assertSafeKey(key);
      const response = await signedFetch({
        method: 'PUT',
        key,
        headers: {
          'x-amz-copy-source': `/${bucket}/${encodeKey(sourceKey)}`,
        },
      });
      if (!response.ok) await readError(response, 'COPY', key);
      const text = typeof response.text === 'function' ? await response.text() : '';
      if (text.includes('<Error>')) fail(`S3 COPY ${key} failed: ${text}`);
    },

    async listObjects({ prefix = '' } = {}) {
      const contents = [];
      const seenTokens = new Set();
      let token = '';
      do {
        if (token) {
          if (seenTokens.has(token)) fail('S3 LIST failed: continuation token did not advance.');
          seenTokens.add(token);
        }
        const query = {
          'list-type': '2',
          'max-keys': String(maxKeys),
        };
        if (prefix) query.prefix = prefix;
        if (token) query['continuation-token'] = token;
        const response = await signedFetch({ method: 'GET', query });
        if (!response.ok) await readError(response, 'LIST', prefix || bucket);
        const xml = typeof response.text === 'function' ? await response.text() : '';
        const page = parseListObjects(xml);
        contents.push(...page.contents);
        token = page.truncated ? page.nextToken : '';
        if (page.truncated && !token) {
          fail('S3 LIST failed: the page was truncated without a continuation token.');
        }
      } while (token);
      return contents;
    },

    async deleteObjects(keys) {
      const unique = [...new Set(keys)];
      for (let index = 0; index < unique.length; index += 1000) {
        const chunk = unique.slice(index, index + 1000);
        for (const key of chunk) assertSafeKey(key);
        if (chunk.length === 0) continue;
        const xml = `<Delete><Quiet>true</Quiet>${chunk.map((key) => (
          `<Object><Key>${xmlEscape(key)}</Key></Object>`
        )).join('')}</Delete>`;
        const payload = Buffer.from(xml);
        const response = await signedFetch({
          method: 'POST',
          query: { delete: '' },
          headers: {
            'content-type': 'application/xml',
            'content-md5': createHash('md5').update(payload).digest('base64'),
          },
          body: payload,
        });
        if (!response.ok) await readError(response, 'DELETE', bucket);
        const text = typeof response.text === 'function' ? await response.text() : '';
        if (text.includes('<Error>')) fail(`S3 DELETE failed: ${text}`);
      }
    },
  };
}
