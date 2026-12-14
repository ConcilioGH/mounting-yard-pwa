"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const {
  startServer,
  safeMeetingRelativePath,
  safeFileName,
} = require("../lan-sync-server.js");

assert.equal(safeMeetingRelativePath("meetings/2026-12-02-warwick-farm"), "meetings/2026-12-02-warwick-farm");
assert.equal(safeMeetingRelativePath("../meetings/secret"), null);
assert.equal(safeFileName("track_2026-12-02_mounting-yard-assessments.csv"), "track_2026-12-02_mounting-yard-assessments.csv");
assert.equal(safeFileName("../etc/passwd"), null);
assert.equal(safeFileName("notes.txt"), null);
assert.equal(safeFileName("track_2026-12-02_resulted-sp.json"), "track_2026-12-02_resulted-sp.json");

async function request(port, { method, path: urlPath, token, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method,
        path: urlPath,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode, json: text ? JSON.parse(text) : {} });
        });
      },
    );
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

(async () => {
  const token = "test-token";
  const { server, port } = await startServer({ token, port: 0, host: "127.0.0.1" });
  try {
    const preflight = await request(port, { method: "OPTIONS", path: "/v1/live" });
    assert.equal(preflight.status, 204);

    const denied = await request(port, { method: "GET", path: "/v1/status" });
    assert.equal(denied.status, 401);

    const status = await request(port, { method: "GET", path: "/v1/status", token });
    assert.equal(status.status, 200);
    assert.equal(status.json.ok, true);
    assert.equal(status.json.service, "lan-sync");

    const tmpMeetings = path.join(process.cwd(), "meetings", "_lan-sync-test");
    fs.mkdirSync(tmpMeetings, { recursive: true });
    const saved = await request(port, {
      method: "POST",
      path: "/v1/export",
      token,
      body: {
        folderPath: "meetings/_lan-sync-test",
        filename: "test_2026-12-02_mounting-yard-assessments.csv",
        content: "assessment_key,horse\nR1-1,Demo\n",
      },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(saved.json.savedTo, "meetings/_lan-sync-test/test_2026-12-02_mounting-yard-assessments.csv");
    const written = fs.readFileSync(path.join(tmpMeetings, "test_2026-12-02_mounting-yard-assessments.csv"), "utf8");
    assert.match(written, /Demo/);

    const pulled = await request(port, {
      method: "GET",
      path: "/v1/file?path=meetings/_lan-sync-test/test_2026-12-02_mounting-yard-assessments.csv",
      token,
    });
    assert.equal(pulled.status, 200);
    assert.match(pulled.json.content, /Demo/);

    const liveA = await request(port, {
      method: "POST",
      path: "/v1/live",
      token,
      body: {
        folderPath: "meetings/_lan-sync-test",
        meetingId: "2026-11-14-sandown-hillside",
        deviceId: "ipad",
        assessments: {
          "R1-1": {
            positive: { "Clean+": 2 },
            negative: {},
            gear: {},
            notes: "",
            updatedAt: "2026-12-02T00:00:10.000Z",
          },
        },
      },
    });
    assert.equal(liveA.status, 200, JSON.stringify(liveA.json));
    assert.equal(liveA.json.doc.assessments["R1-1"].positive["Clean+"], 2);

    const liveB = await request(port, {
      method: "POST",
      path: "/v1/live",
      token,
      body: {
        folderPath: "meetings/_lan-sync-test",
        meetingId: "2026-11-14-sandown-hillside",
        deviceId: "laptop",
        assessments: {
          "R1-2": {
            positive: {},
            negative: {},
            gear: {},
            notes: "",
            updatedAt: "2026-12-02T00:00:11.000Z",
          },
        },
      },
    });
    assert.equal(liveB.json.doc.assessments["R1-1"].positive["Clean+"], 2, "older/missing laptop key must not wipe iPad");
    assert.ok(liveB.json.doc.assessments["R1-2"]);

    const simultaneous = await request(port, {
      method: "POST",
      path: "/v1/live",
      token,
      body: {
        folderPath: "meetings/_lan-sync-test",
        meetingId: "2026-11-14-sandown-hillside",
        deviceId: "laptop",
        assessments: {
          "R1-1": {
            positive: { "Fluent+": 1 },
            negative: {},
            gear: {},
            notes: "",
            updatedAt: "2026-12-02T00:00:12.000Z",
          },
        },
      },
    });
    assert.equal(simultaneous.json.doc.assessments["R1-1"].positive["Clean+"], 2);
    assert.equal(simultaneous.json.doc.assessments["R1-1"].positive["Fluent+"], 1);

    const cleared = await request(port, {
      method: "POST",
      path: "/v1/live",
      token,
      body: {
        folderPath: "meetings/_lan-sync-test",
        meetingId: "2026-11-14-sandown-hillside",
        deviceId: "ipad",
        assessments: {
          "R1-1": {
            positive: { "Clean+": 0, "Fluent+": 1 },
            negative: {},
            gear: {},
            notes: "",
            updatedAt: "2026-12-02T00:00:20.000Z",
          },
        },
      },
    });
    assert.equal(cleared.json.doc.assessments["R1-1"].positive["Clean+"], 0);
    assert.equal(cleared.json.doc.assessments["R1-1"].positive["Fluent+"], 1);

    const echo = await request(port, {
      method: "POST",
      path: "/v1/live",
      token,
      body: {
        folderPath: "meetings/_lan-sync-test",
        meetingId: "2026-11-14-sandown-hillside",
        deviceId: "ipad",
        assessments: {
          "R1-1": {
            positive: { "Clean+": 0, "Fluent+": 1 },
            negative: {},
            gear: {},
            notes: "",
            updatedAt: "2026-12-02T00:00:20.000Z",
          },
        },
      },
    });
    assert.equal(echo.json.unchanged, true);
    assert.equal(echo.json.revision, cleared.json.revision, "unchanged POST must not increase hub revision");

    const pulledLive = await request(port, {
      method: "GET",
      path: "/v1/live?folder=meetings/_lan-sync-test",
      token,
    });
    assert.equal(pulledLive.status, 200);
    assert.equal(pulledLive.json.doc.assessments["R1-1"].updatedAt, "2026-12-02T00:00:20.000Z");

    const jsonSaved = await request(port, {
      method: "POST",
      path: "/v1/export",
      token,
      body: {
        folderPath: "meetings/_lan-sync-test",
        filename: "test_2026-12-02_resulted-sp.json",
        content: JSON.stringify({ meetingId: "demo", races: {} }),
      },
    });
    assert.equal(jsonSaved.status, 200, JSON.stringify(jsonSaved.json));
    assert.equal(jsonSaved.json.savedTo, "meetings/_lan-sync-test/test_2026-12-02_resulted-sp.json");

    fs.rmSync(tmpMeetings, { recursive: true, force: true });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  console.log("lan-sync-server tests passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
