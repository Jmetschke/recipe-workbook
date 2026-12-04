const { randomUUID } = require("node:crypto");
const multer = require("multer");
const { client } = require("./db");
const { emailConfigured } = require("./recipe-alerts");

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1 } });

const run = (sql, args = []) => client.execute({ sql, args });

function registerRecipeExtras(app, asyncRoute) {
  const coaPath = "/api/recipes/:id/coas";
  app.get(coaPath, asyncRoute(async (req, res) => {
    const { rows } = await run("SELECT id, filename FROM recipe_coa WHERE recipe_id = ? ORDER BY uploaded_at, rowid", [req.params.id]);
    res.json(rows);
  }));

  app.post(coaPath, upload.single("coa"), asyncRoute(async (req, res) => {
    const file = req.file;
    if (!file || !/\.pdf$/i.test(file.originalname) || !file.buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
      return res.status(400).json({ error: "Choose a COA in PDF format." });
    }
    const id = randomUUID();
    const filename = file.originalname.slice(0, -4).slice(0, 180) + ".pdf";
    const statements = [{
      sql: "INSERT INTO recipe_coa (id, recipe_id, filename) SELECT ?, id, ? FROM recipes WHERE id = ?",
      args: [id, filename, req.params.id]
    }];
    const chunkSize = 256 * 1024;
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      statements.push({
        sql: "INSERT INTO recipe_coa_chunks SELECT id, ?, ? FROM recipe_coa WHERE id = ?",
        args: [offset, file.buffer.subarray(offset, offset + chunkSize), id]
      });
    }
    const [result] = await client.batch(statements, "write");
    if (!result.rowsAffected) return res.status(404).json({ error: "Recipe not found." });
    res.status(201).json({ id, filename });
  }));

  app.get(coaPath + "/:coaId", asyncRoute(async (req, res) => {
    const { rows } = await run(`SELECT c.filename, b.contents FROM recipe_coa c
      JOIN recipe_coa_chunks b ON b.coa_id = c.id WHERE c.recipe_id = ? AND c.id = ? ORDER BY b.position`,
    [req.params.id, req.params.coaId]);
    if (!rows.length) return res.status(404).json({ error: "COA not found." });
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline; filename*=UTF-8''" + encodeURIComponent(rows[0].filename).replace(/['()*]/g, ""),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store"
    });
    res.send(Buffer.concat(rows.map((row) => Buffer.from(row.contents))));
  }));

  app.get("/api/alerts", asyncRoute(async (req, res) => {
    const [recipients, rules] = await Promise.all([
      run("SELECT email FROM alert_recipients ORDER BY email"),
      run("SELECT id, email, kind, lead_days FROM alert_rules ORDER BY id DESC")
    ]);
    res.json({ recipients: recipients.rows, rules: rules.rows, email_configured: emailConfigured() });
  }));

  app.post("/api/alerts/recipients", asyncRoute(async (req, res) => {
    const email = String(req.body.email || "").trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
      return res.status(400).json({ error: "Enter a valid email address." });
    }
    await run("INSERT OR IGNORE INTO alert_recipients (email) VALUES (?)", [email]);
    res.status(201).json({ email });
  }));

  app.post("/api/alerts/rules", asyncRoute(async (req, res) => {
    const { email, kind, lead_days } = req.body;
    if (!["upcoming", "changed", "published"].includes(kind)) {
      return res.status(400).json({ error: "Choose an alert type." });
    }
    const days = kind === "upcoming" && (typeof lead_days === "number" || /^\d+$/.test(lead_days)) ? Number(lead_days) : null;
    if (kind === "upcoming" && (!Number.isInteger(days) || days < 0 || days > 365)) {
      return res.status(400).json({ error: "Enter a whole number from 0 to 365 for days before production." });
    }
    const result = await run(`INSERT OR IGNORE INTO alert_rules (email, kind, lead_days)
      SELECT email, ?, ? FROM alert_recipients WHERE email = ?`, [kind, days ?? 0, String(email || "")]);
    if (!result.rowsAffected) return res.status(400).json({ error: "Select a saved recipient and an alert they do not already have." });
    res.status(201).json({ ok: true });
  }));

  app.delete("/api/alerts/rules/:id", asyncRoute(async (req, res) => {
    await client.batch([
      { sql: "DELETE FROM alert_deliveries WHERE rule_id = ?", args: [req.params.id] },
      { sql: "DELETE FROM alert_rules WHERE id = ?", args: [req.params.id] }
    ], "write");
    res.json({ ok: true });
  }));
}

module.exports = { registerRecipeExtras };
