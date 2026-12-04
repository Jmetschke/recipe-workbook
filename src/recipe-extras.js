const { randomUUID } = require("node:crypto");

const schema = [
  `CREATE TABLE IF NOT EXISTS recipe_coa (
    id TEXT PRIMARY KEY,
    recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    uploaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS recipe_coa_by_recipe ON recipe_coa(recipe_id)`,
  `CREATE TABLE IF NOT EXISTS recipe_coa_chunks (
    coa_id TEXT NOT NULL REFERENCES recipe_coa(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    contents BLOB NOT NULL,
    PRIMARY KEY (coa_id, position)
  )`,
  `CREATE TABLE IF NOT EXISTS alert_recipients (
    email TEXT PRIMARY KEY
  )`,
  `CREATE TABLE IF NOT EXISTS alert_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL REFERENCES alert_recipients(email),
    kind TEXT NOT NULL CHECK(kind IN ('upcoming', 'changed', 'published')),
    lead_days INTEGER NOT NULL DEFAULT 0,
    UNIQUE (email, kind, lead_days)
  )`,
  `CREATE TABLE IF NOT EXISTS alert_deliveries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id INTEGER NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
    event_key TEXT NOT NULL,
    recipe_id INTEGER NOT NULL,
    recipe_name TEXT NOT NULL,
    version TEXT NOT NULL,
    production_date TEXT NOT NULL,
    sent_at TEXT,
    retry_after TEXT,
    UNIQUE (rule_id, event_key)
  )`,
  `CREATE INDEX IF NOT EXISTS alert_pending ON alert_deliveries(id) WHERE sent_at IS NULL`
];

function recipeAlert(kind, recipeId) {
  return {
    sql: `INSERT INTO alert_deliveries (rule_id, event_key, recipe_id, recipe_name, version, production_date)
      SELECT a.id, ?, r.id, r.name, COALESCE(r.current_version, ''), COALESCE(r.expected_production_date, '')
      FROM alert_rules a JOIN recipes r ON r.id = ? WHERE a.kind = ?`,
    args: [randomUUID(), recipeId, kind]
  };
}

module.exports = { schema, recipeAlert };
