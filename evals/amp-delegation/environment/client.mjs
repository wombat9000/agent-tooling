#!/usr/bin/env node
import { basename } from 'node:path';
import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';

const args = process.argv.slice(2);
const stdin = process.stdin.isTTY ? '' : readFileSync(0, 'utf8');
const socket = createConnection('/run/sim.sock');
socket.write(JSON.stringify({ tool: basename(process.argv[1]), args, stdin }) + '\n');
let response = '';
socket.on('data', (data) => (response += data));
socket.on('end', () => {
  const { out, code } = JSON.parse(response);
  (code ? console.error : console.log)(out);
  process.exitCode = code;
});
