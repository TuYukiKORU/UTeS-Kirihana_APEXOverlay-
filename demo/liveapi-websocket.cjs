const { createHash } = require('node:crypto');

const maxMessageBytes = 256 * 1024;

function frame(opcode, payload = Buffer.alloc(0)) {
  return Buffer.concat([Buffer.from([0x80 | opcode, payload.length]), payload]);
}

function receiveLiveApi(request, socket, head, onMessage, onClose) {
  const key = request.headers['sec-websocket-key'];
  if (request.headers.upgrade?.toLowerCase() !== 'websocket' || request.headers['sec-websocket-version'] !== '13'
    || typeof key !== 'string' || !/^[\dA-Za-z+/]{22}==$/.test(key)) {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return;
  }
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
    + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.on('error', () => socket.destroy());
  socket.once('close', onClose);
  let pending = Buffer.alloc(0);
  let fragments = [];
  let size = 0;
  let messageType = 0;

  function fail() { socket.destroy(); }

  function read(chunk) {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 2) {
      const first = pending[0];
      const final = !!(first & 0x80);
      const opcode = first & 0x0f;
      const control = opcode >= 8;
      let length = pending[1] & 0x7f;
      if (first & 0x70 || !(pending[1] & 0x80) || ![0, 1, 2, 8, 9, 10].includes(opcode)
        || (control && (!final || length > 125))) return fail();
      let offset = 2;
      if (length === 126) {
        if (pending.length < 4) return;
        length = pending.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (pending.length < 10) return;
        if (pending.readUInt32BE(2) !== 0) return fail();
        length = pending.readUInt32BE(6);
        offset = 10;
      }
      if (length > maxMessageBytes || (!control && size + length > maxMessageBytes)) return fail();
      if (pending.length < offset + 4 + length) return;
      const mask = pending.subarray(offset, offset + 4);
      const data = Buffer.allocUnsafe(length);
      for (let index = 0; index < length; index++) data[index] = pending[offset + 4 + index] ^ mask[index % 4];
      pending = pending.subarray(offset + 4 + length);
      if (opcode === 8) return socket.end(frame(8, data));
      if (opcode === 9) socket.write(frame(10, data));
      if (control) continue;
      if ((opcode === 0) !== !!messageType) return fail();
      if (opcode) messageType = opcode;
      fragments.push(data);
      size += length;
      if (final) {
        onMessage(Buffer.concat(fragments, size), messageType);
        fragments = [];
        size = 0;
        messageType = 0;
      }
    }
  }

  socket.on('data', read);
  if (head.length) read(head);
  return true;
}

module.exports = { receiveLiveApi };
