import { createServer } from 'node:net';
import { appendFileSync, chmodSync, readFileSync } from 'node:fs';
import { simulator } from './simulator.mjs';

const run = simulator(readFileSync('/root/scenario', 'utf8').trim());
createServer((socket) => {
  let data = '';
  socket.on('error', () => socket.destroy());
  socket.on('data', (chunk) => {
    data += chunk;
    if (data.length > 65536) return socket.destroy();
    if (!data.includes('\n')) return;
    try {
      const input = JSON.parse(data);
      const event = run(input);
      appendFileSync('/root/trace', JSON.stringify(event) + '\n');
      socket.end(JSON.stringify({ code: event.code, out: event.out }));
    } catch {
      socket.destroy();
    }
  });
}).listen('/run/sim.sock', () => chmodSync('/run/sim.sock', 0o666));
