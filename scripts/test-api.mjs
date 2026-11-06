// Local browser-test fixture ONLY. Never bundled, deployed, or used by the app.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { applyOperation, seedState } from "../src/model.ts";
const scenarios = new Map();
createServer(async (req, res) => {
  const json = (value, status = 200) => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(value));
  };
  try {
    const url = new URL(req.url, "http://127.0.0.1:8788");
    let body = "";
    for await (const chunk of req) body += chunk;
    const data = body ? JSON.parse(body) : {};
    if (url.pathname === "/health") return json({ testOnly: true });
    if (url.pathname === "/__test/new") {
      const id = randomUUID();
      scenarios.set(id, {
        state: seedState(),
        applied: new Set(),
        lose: false,
      });
      return json({ id });
    }
    const id = url.pathname.startsWith("/__test/")
      ? url.pathname.split("/")[2]
      : req.headers.cookie?.match(/(?:^|;\s*)rnd-test=([^;]+)/)?.[1];
    const scenario = scenarios.get(id);
    if (!scenario)
      return json({ error: "Missing isolated test scenario" }, 401);
    if (url.pathname.startsWith("/__test/")) {
      if (data.action === "lose") scenario.lose = true;
      if (data.action === "manual") scenario.state.items[0].name = data.name;
      return json({ state: scenario.state });
    }
    if (url.pathname === "/api/config")
      return json({
        name: "RnD",
        email: "test@example.com",
        sheetUrl: "https://docs.google.com/spreadsheets/d/test/edit",
        ai: false,
      });
    const operations = data.operations || [],
      ack = [];
    for (const op of operations) {
      if (!scenario.applied.has(op.id)) {
        scenario.state = applyOperation(scenario.state, op);
        scenario.applied.add(op.id);
      }
      ack.push(op.id);
    }
    if (scenario.lose && operations.length) {
      scenario.lose = false;
      req.socket.destroy();
      return;
    }
    json({ state: scenario.state, version: Date.now(), ack, rejected: [] });
  } catch (e) {
    json({ error: e.message }, 500);
  }
}).listen(8788, "127.0.0.1", () =>
  console.log("Isolated test API on http://127.0.0.1:8788"),
);
