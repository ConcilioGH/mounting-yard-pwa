#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { emptyLiveDoc, mergeLiveDoc } = require("./lan-sync-live-merge.js");

const ROOT = path.resolve(process.env.LAN_SYNC_ROOT || path.join(__dirname, ".."));
const STATE_DIR = path.join(ROOT, ".lan-sync");
const DEFAULT_PORT = 8787;
const STARTED_AT = new Date().toISOString();

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Private-Network": "true",
};

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...CORS_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function listLanIPv4() {
  const out = [];
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const addr of addrs || []) {
      const family = addr.family === "IPv4" || addr.family === 4;
      if (family && !addr.internal) out.push(addr.address);
    }
  }
  return [...new Set(out)];
}

function safeMeetingRelativePath(folderPath) {
  const normalized = String(folderPath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
  if (!normalized.startsWith("meetings/")) return null;
  if (normalized.includes("..")) return null;
  return normalized;
}

function safeFileName(filename) {
  const base = String(filename ?? "").replace(/\\/g, "/").split("/").pop() ?? "";
  if (!base) return null;
  if (base.includes("..")) return null;
  const lower = base.toLowerCase();
  if (!lower.endsWith(".csv") && !lower.endsWith(".json")) return null;
  return base;
}

function ensureStateDir() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
}

function readOrCreateToken() {
  ensureStateDir();
  const tokenPath = path.join(STATE_DIR, "token");
  if (process.env.LAN_SYNC_TOKEN) return String(process.env.LAN_SYNC_TOKEN).trim();
  if (fs.existsSync(tokenPath)) {
    const existing = fs.readFileSync(tokenPath, "utf8").trim();
    if (existing) return existing;
  }
  const token = crypto.randomBytes(24).toString("hex");
  fs.writeFileSync(tokenPath, `${token}\n`, "utf8");
  return token;
}

function bearerToken(req, bodyToken) {
  const header = String(req.headers.authorization || "");
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (match) return match[1].trim();
  if (bodyToken) return String(bodyToken).trim();
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    return String(url.searchParams.get("token") || "").trim();
  } catch {
    return "";
  }
}

function unauthorized(req, res, expected, provided) {
  if (!provided || provided !== expected) {
    json(res, 401, { ok: false, error: "Unauthorized" });
    return true;
  }
  return false;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 8_000_000) {
        reject(new Error("Body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function listMeetingMasters() {
  const meetingsRoot = path.join(ROOT, "meetings");
  if (!fs.existsSync(meetingsRoot)) return [];
  const out = [];
  for (const name of fs.readdirSync(meetingsRoot)) {
    const folder = path.join(meetingsRoot, name);
    let stat;
    try {
      stat = fs.statSync(folder);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;
    if (!/^\d{4}-\d{2}-\d{2}-/.test(name)) continue;
    const master = fs.readdirSync(folder).find((file) => file.toLowerCase().endsWith("_master.csv"));
    if (!master) continue;
    out.push({
      folder: `meetings/${name}`,
      fileName: master,
      path: `meetings/${name}/${master}`,
    });
  }
  out.sort((a, b) => b.folder.localeCompare(a.folder));
  return out;
}

function writeExport(folderPath, filename, content) {
  const folder = safeMeetingRelativePath(folderPath);
  const file = safeFileName(filename);
  if (!folder || !file) throw new Error("Invalid path or filename");
  const destDir = path.join(ROOT, folder);
  const destFile = path.join(destDir, file);
  fs.mkdirSync(destDir, { recursive: true });
  fs.writeFileSync(destFile, content, "utf8");
  return `${folder}/${file}`;
}

function liveSyncPath(folderPath) {
  const folder = safeMeetingRelativePath(folderPath);
  if (!folder) return null;
  return { folder, absolute: path.join(ROOT, folder, "live-sync.json") };
}

function readLiveDoc(folderPath) {
  const dest = liveSyncPath(folderPath);
  if (!dest) return null;
  if (!fs.existsSync(dest.absolute)) return emptyLiveDoc("");
  try {
    return JSON.parse(fs.readFileSync(dest.absolute, "utf8"));
  } catch {
    return emptyLiveDoc("");
  }
}

function writeLiveDoc(folderPath, doc) {
  const dest = liveSyncPath(folderPath);
  if (!dest) throw new Error("Invalid meeting folder");
  fs.mkdirSync(path.join(ROOT, dest.folder), { recursive: true });
  fs.writeFileSync(dest.absolute, `${JSON.stringify(doc)}\n`, "utf8");
  return `${dest.folder}/live-sync.json`;
}

function readMeetingFile(relativePath) {
  const normalized = String(relativePath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  if (!normalized.startsWith("meetings/")) return null;
  if (normalized.includes("..")) return null;
  const lower = normalized.toLowerCase();
  if (!lower.endsWith(".csv") && !lower.endsWith(".json")) return null;
  const absolute = path.join(ROOT, normalized);
  if (!absolute.startsWith(path.join(ROOT, "meetings"))) return null;
  if (!fs.existsSync(absolute)) return null;
  return { path: normalized, content: fs.readFileSync(absolute, "utf8") };
}

function appendLog(line) {
  try {
    ensureStateDir();
    fs.appendFileSync(path.join(STATE_DIR, "lan-sync.log"), `${new Date().toISOString()} ${line}\n`);
  } catch {
    /* ignore */
  }
}

async function handleRequest(req, res, token) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }

  let url;
  try {
    url = new URL(req.url || "/", "http://127.0.0.1");
  } catch {
    json(res, 400, { ok: false, error: "Invalid URL" });
    return;
  }

  const route = url.pathname.replace(/\/+$/, "") || "/";

  if (req.method === "GET" && route === "/") {
    const body = "lan-sync";
    res.writeHead(200, { ...CORS_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
    res.end(body);
    return;
  }

  if (req.method === "GET" && route === "/v1/status") {
    const provided = bearerToken(req);
    if (unauthorized(req, res, token, provided)) return;
    json(res, 200, {
      ok: true,
      service: "lan-sync",
      hostname: os.hostname(),
      ips: listLanIPv4(),
      port: Number(process.env.LAN_SYNC_PORT || DEFAULT_PORT),
      startedAt: STARTED_AT,
      meetingsRoot: "meetings",
    });
    return;
  }

  if (req.method === "GET" && route === "/v1/meetings") {
    const provided = bearerToken(req);
    if (unauthorized(req, res, token, provided)) return;
    json(res, 200, { ok: true, meetings: listMeetingMasters() });
    return;
  }

  if (req.method === "GET" && route === "/v1/file") {
    const provided = bearerToken(req);
    if (unauthorized(req, res, token, provided)) return;
    const filePath = url.searchParams.get("path") || "";
    const file = readMeetingFile(filePath);
    if (!file) {
      json(res, 404, { ok: false, error: "File not found" });
      return;
    }
    json(res, 200, { ok: true, path: file.path, content: file.content });
    return;
  }

  if (req.method === "GET" && route === "/v1/live") {
    const provided = bearerToken(req);
    if (unauthorized(req, res, token, provided)) return;
    const folder = url.searchParams.get("folder") || "";
    const dest = liveSyncPath(folder);
    if (!dest) {
      json(res, 400, { ok: false, error: "Invalid folder" });
      return;
    }
    const doc = readLiveDoc(folder);
    const clientRev = Number(url.searchParams.get("rev") || 0);
    if (clientRev && Number(doc.revision || 0) === clientRev) {
      json(res, 200, { ok: true, unchanged: true, revision: doc.revision });
      return;
    }
    json(res, 200, { ok: true, unchanged: false, revision: doc.revision || 0, doc });
    return;
  }

  if (req.method === "POST" && route === "/v1/live") {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      json(res, 400, { ok: false, error: error instanceof Error ? error.message : "Invalid JSON" });
      return;
    }
    const provided = bearerToken(req, body.token);
    if (unauthorized(req, res, token, provided)) return;
    try {
      const existing = readLiveDoc(body.folderPath);
      const merged = mergeLiveDoc(existing, body);
      const unchanged = Number(merged.revision || 0) === Number(existing.revision || 0);
      const dest = liveSyncPath(body.folderPath);
      if (!dest) throw new Error("Invalid meeting folder");
      const savedTo = unchanged
        ? `${dest.folder}/live-sync.json`
        : writeLiveDoc(body.folderPath, merged);
      appendLog(
        `live ${savedTo} rev=${merged.revision} unchanged=${unchanged} meetingId=${merged.meetingId} device=${body.deviceId || ""} keys=${Object.keys(merged.assessments || {}).length}`,
      );
      json(res, 200, { ok: true, unchanged, savedTo, revision: merged.revision, doc: merged });
    } catch (error) {
      json(res, 400, { ok: false, error: error instanceof Error ? error.message : "Live write failed" });
    }
    return;
  }

  if (req.method === "POST" && route === "/v1/export") {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      json(res, 400, { ok: false, error: error instanceof Error ? error.message : "Invalid JSON" });
      return;
    }
    const provided = bearerToken(req, body.token);
    if (unauthorized(req, res, token, provided)) return;
    try {
      const savedTo = writeExport(body.folderPath, body.filename, String(body.content ?? ""));
      appendLog(`export ${savedTo}`);
      json(res, 200, { ok: true, savedTo });
    } catch (error) {
      json(res, 400, { ok: false, error: error instanceof Error ? error.message : "Write failed" });
    }
    return;
  }

  json(res, 404, { ok: false, error: "Not found" });
}

function tlsHostnames() {
  const hosts = ["localhost", "127.0.0.1", "::1", os.hostname(), ...listLanIPv4()];
  return [...new Set(hosts.filter(Boolean))];
}

function pemTls(via = "pem") {
  const certPath = path.join(STATE_DIR, "cert.pem");
  const keyPath = path.join(STATE_DIR, "key.pem");
  if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) return null;
  return { type: "pem", certPath, keyPath, via };
}

function pfxTls() {
  const pfxPath = path.join(STATE_DIR, "lan-sync.pfx");
  const passPath = path.join(STATE_DIR, "pfx-pass");
  if (!fs.existsSync(pfxPath) || !fs.existsSync(passPath)) return null;
  return {
    type: "pfx",
    pfxPath,
    passphrase: fs.readFileSync(passPath, "utf8").trim(),
    via: "pfx",
  };
}

function resolveMkcertBin() {
  if (process.env.MKCERT_BIN && fs.existsSync(process.env.MKCERT_BIN)) return process.env.MKCERT_BIN;
  const which = spawnSync(process.platform === "win32" ? "where.exe" : "which", ["mkcert"], {
    encoding: "utf8",
  });
  if (which.status === 0) {
    const found = String(which.stdout || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && fs.existsSync(line));
    if (found) return found;
  }
  const wingetRoot = path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Packages");
  if (fs.existsSync(wingetRoot)) {
    const match = fs
      .readdirSync(wingetRoot)
      .find((name) => name.toLowerCase().startsWith("filosottile.mkcert"));
    if (match) {
      const exe = path.join(wingetRoot, match, "mkcert.exe");
      if (fs.existsSync(exe)) return exe;
    }
  }
  return null;
}

function tryMkcert(hosts) {
  const bin = resolveMkcertBin();
  if (!bin) return null;
  ensureStateDir();
  const certPath = path.join(STATE_DIR, "cert.pem");
  const keyPath = path.join(STATE_DIR, "key.pem");
  const names = hosts && hosts.length ? hosts : tlsHostnames();
  const result = spawnSync(bin, ["-cert-file", certPath, "-key-file", keyPath, ...names], {
    encoding: "utf8",
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0) return null;
  return pemTls("mkcert");
}

function tryPowershellCert(hosts) {
  const script = path.join(__dirname, "lan-sync-make-cert.ps1");
  if (!fs.existsSync(script)) return null;
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Hosts", hosts.join(",")],
    { encoding: "utf8" },
  );
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0) return null;
  return pfxTls() ? { ...pfxTls(), via: "powershell" } : null;
}

function loadTls() {
  const existingPem = pemTls("mkcert");
  if (existingPem) return existingPem;
  const hosts = tlsHostnames();
  const mkcert = tryMkcert(hosts);
  if (mkcert) return mkcert;
  const existing = pfxTls();
  if (existing) return existing;
  return tryPowershellCert(hosts);
}

function createAppServer(token, { tls } = {}) {
  const listener = async (req, res) => {
    try {
      await handleRequest(req, res, token);
    } catch (error) {
      appendLog(`error ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent) json(res, 500, { ok: false, error: "Server error" });
    }
  };
  if (tls) {
    const options =
      tls.type === "pfx"
        ? { pfx: fs.readFileSync(tls.pfxPath), passphrase: tls.passphrase }
        : { cert: fs.readFileSync(tls.certPath), key: fs.readFileSync(tls.keyPath) };
    return https.createServer(options, listener);
  }
  return http.createServer(listener);
}

function startServer(options = {}) {
  const token = options.token || readOrCreateToken();
  const port = options.port ?? Number(process.env.LAN_SYNC_PORT || DEFAULT_PORT);
  const host = options.host || "0.0.0.0";
  const tls = options.tls;
  const server = createAppServer(token, { tls });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const address = server.address();
      resolve({
        server,
        token,
        port: typeof address === "object" && address ? address.port : port,
        tls: Boolean(tls),
      });
    });
  });
}

async function main() {
  const allowHttp = process.env.LAN_SYNC_HTTP === "1";
  const token = readOrCreateToken();
  const tls = allowHttp ? null : loadTls();
  if (!allowHttp && !tls) {
    console.error("LAN sync needs HTTPS certificates.");
    console.error("Install mkcert and run: npm run sync:certs");
    console.error("Or run: npm run sync:certs  (PowerShell self-signed fallback)");
    process.exit(1);
  }
  let started;
  try {
    started = await startServer({ token, tls });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : "";
    if (code === "EADDRINUSE") {
      const port = Number(process.env.LAN_SYNC_PORT || DEFAULT_PORT);
      console.error(`LAN sync already listening on port ${port}; not starting a second listener.`);
      process.exit(0);
    }
    throw error;
  }
  const ips = listLanIPv4();
  const scheme = started.tls ? "https" : "http";
  console.log(`LAN sync listening (${tls?.via || "http"})`);
  console.log(`  ${scheme}://127.0.0.1:${started.port}/v1/status`);
  for (const ip of ips) {
    console.log(`  ${scheme}://${ip}:${started.port}/v1/status`);
  }
  console.log(`Token: ${token}`);
  console.log("On the iPad, paste that URL and token into Yard → Laptop.");
  if (started.tls && tls?.via !== "mkcert") {
    console.log("Safari will not trust a self-signed cert from the Vercel PWA until you install mkcert's CA (preferred) or this cert on the iPad.");
  }
  appendLog(`listen ${scheme} port=${started.port} via=${tls?.via || "http"}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[ERROR] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}

module.exports = {
  startServer,
  safeMeetingRelativePath,
  safeFileName,
  writeExport,
  listLanIPv4,
  tlsHostnames,
  tryMkcert,
  readOrCreateToken,
  mergeLiveDoc,
  DEFAULT_PORT,
};
