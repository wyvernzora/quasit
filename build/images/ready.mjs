// The CLI binds RPC only after model validation and metrics startup.
import { connect } from 'node:net';
import process from 'node:process';

const host = process.env.QUASIT_HOST ?? '127.0.0.1';
const socket = connect(Number(process.env.QUASIT_PORT ?? 7421), host);
socket.once('connect', () => socket.destroy());
socket.once('error', () => process.exit(1));
