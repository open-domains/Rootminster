import net from 'node:net';

// Minimal clamd client over TCP (the INSTREAM command), used to scan every hosted
// file before it is written. See docs/hosting.md for the ClamAV container.

const CHUNK = 64 * 1024;

function connect({ host, port, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs, () => socket.destroy(Object.assign(new Error('ClamAV did not answer in time'), { code: 'CLAMAV_TIMEOUT' })));
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
  });
}

function readReply(socket) {
  return new Promise((resolve, reject) => {
    const parts = [];
    socket.on('data', (data) => parts.push(data));
    socket.once('end', () => resolve(Buffer.concat(parts).toString('utf8').replace(/\0/g, '').trim()));
    socket.once('error', reject);
    socket.once('close', (hadError) => { if (!hadError) resolve(Buffer.concat(parts).toString('utf8').replace(/\0/g, '').trim()); });
  });
}

// Reply lines look like "stream: OK", "stream: Eicar-Test-Signature FOUND" or
// "INSTREAM size limit exceeded. ERROR".
export function parseScanReply(reply) {
  const text = String(reply || '').trim();
  const found = /^(?:stream|\S+):\s*(.+)\s+FOUND$/.exec(text);
  if (found) return { clean: false, signature: found[1].trim() };
  if (/:\s*OK$/.test(text)) return { clean: true, signature: null };
  throw Object.assign(new Error(`ClamAV could not scan the file: ${text || 'no reply'}`), { code: 'CLAMAV_ERROR' });
}

export async function scanBuffer(buffer, { host = 'clamav', port = 3310, timeoutMs = 30_000 } = {}) {
  const socket = await connect({ host, port, timeoutMs });
  const reply = readReply(socket);
  socket.write('zINSTREAM\0');
  for (let offset = 0; offset < buffer.length; offset += CHUNK) {
    const chunk = buffer.subarray(offset, offset + CHUNK);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(chunk.length);
    socket.write(size);
    socket.write(chunk);
  }
  socket.end(Buffer.alloc(4));
  try {
    return parseScanReply(await reply);
  } finally {
    socket.destroy();
  }
}

export async function pingClamav({ host = 'clamav', port = 3310, timeoutMs = 5_000 } = {}) {
  try {
    const socket = await connect({ host, port, timeoutMs });
    const reply = readReply(socket);
    socket.end('zVERSION\0');
    const version = await reply;
    socket.destroy();
    return { ok: Boolean(version), version };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

// Scans files one at a time and stops at the first infected file. Any scanner error
// is thrown, so callers fail closed.
export async function scanFiles(files, options) {
  for (const file of files) {
    const result = await scanBuffer(file.buffer, options);
    if (!result.clean) return { clean: false, path: file.path, signature: result.signature };
  }
  return { clean: true };
}
