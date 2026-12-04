const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recipe-alerts-"));
process.env.DATABASE_PATH = path.join(dir, "test.sqlite");
delete process.env.TURSO_DATABASE_URL;
const db = require("../src/db");
const { deliverAlerts } = require("../src/recipe-alerts");

test("alert rules send for saved changes, publication, and the Central Time reminder window", async (t) => {
  t.after(() => {
    db.client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await db.migrate();
  await db.client.batch([
    "INSERT INTO alert_recipients VALUES ('qa@example.com')",
    "INSERT INTO alert_rules (email, kind, lead_days) VALUES ('qa@example.com', 'upcoming', 2)",
    "INSERT INTO alert_rules (email, kind) VALUES ('qa@example.com', 'changed'), ('qa@example.com', 'published')"
  ], "write");

  const recipe = await db.createRecipe({ name: "Test Blend", expected_production_date: "2026-12-05" });
  await db.updateRecipe(recipe.id, {});
  await db.updateRecipe(recipe.id, { name: "Updated Blend" });
  await db.publishRecipe(recipe.id);
  const emails = [];
  const send = async (message) => emails.push(message);
  await deliverAlerts(new Date("2026-12-03T05:59:59Z"), send);
  assert.deepEqual(emails.map(({ subject }) => subject), [
    "Recipe changes saved — Updated Blend",
    "Recipe published — Updated Blend"
  ]);

  const due = new Date("2026-12-03T06:00:00Z");
  await Promise.all([deliverAlerts(due, send), deliverAlerts(due, send)]);
  assert.equal(emails.length, 3);
  assert.equal(emails[2].to, "qa@example.com");
  assert.equal(emails[2].subject, "Upcoming production — Updated Blend");
  assert.match(emails[2].text, /Production date: 2026-12-05/);
  await deliverAlerts(due, send);
  assert.equal(emails.length, 3);
});
