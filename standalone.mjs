#!/usr/bin/env node
// Standalone mode (DA-5/F6): same app and UI without the Copilot host. Binds 127.0.0.1 on an ephemeral port
// (or JDA_PORT) and prints the URL. Data lives in the same extension-data folder the canvas uses.
//
// In a container (jda-docker.ps1 / jda-docker.sh) the server listens on 0.0.0.0 (JDA_BIND_HOST) and the browser
// reaches it through the port Docker publishes on the host's 127.0.0.1 (JDA_PUBLIC_HOST); natively both are
// 127.0.0.1. JDA_PATH_MAP tells the canvas which folders of the user's computer the container sees (app/runtime.mjs).
import { createApp } from './app/create-app.mjs';
import { startServer } from './app/http.mjs';

const port = Number(process.env.JDA_PORT || 0);
const host = process.env.JDA_BIND_HOST || '127.0.0.1';
const publicHost = process.env.JDA_PUBLIC_HOST || null;
const app = createApp({ log: (m) => process.stderr.write(`[jda] ${m}\n`) });
const server = await startServer(app, { port, host, publicHost, log: (m) => process.stderr.write(`[jda] ${m}\n`) });
process.stdout.write(`JVM Dump Analyzer em ${server.urlFor('standalone')}\nDados: ${app.dataDir}\nCtrl+C para encerrar.\n`);

const stop = async () => { try { await server.close(); app.close(); } finally { process.exit(0); } };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
