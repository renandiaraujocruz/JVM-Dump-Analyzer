#!/usr/bin/env node
// Standalone mode (DA-5/F6): same app and UI without the Copilot host. Binds 127.0.0.1 on an ephemeral port
// (or JDA_PORT) and prints the URL. Data lives in the same extension-data folder the canvas uses.
import { createApp } from './app/create-app.mjs';
import { startServer } from './app/http.mjs';

const port = Number(process.env.JDA_PORT || 0);
const app = createApp({ log: (m) => process.stderr.write(`[jda] ${m}\n`) });
const server = await startServer(app, { port, log: (m) => process.stderr.write(`[jda] ${m}\n`) });
process.stdout.write(`JVM Dump Analyzer em ${server.urlFor('standalone')}\nDados: ${app.dataDir}\nCtrl+C para encerrar.\n`);

const stop = async () => { try { await server.close(); app.close(); } finally { process.exit(0); } };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
