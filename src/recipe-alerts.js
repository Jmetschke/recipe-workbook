const { client } = require("./db");

const CHICAGO_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit"
});
const LABELS = {
  upcoming: "Upcoming production",
  changed: "Recipe changes saved",
  published: "Recipe published"
};

function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.ALERT_EMAIL_FROM);
}

async function deliverAlerts(now = new Date(), send = sendEmail) {
  const today = CHICAGO_DATE.format(now);
  await client.execute({
    sql: `INSERT OR IGNORE INTO alert_deliveries (rule_id, event_key, recipe_id, recipe_name, version, production_date)
      SELECT a.id, r.id || '/' || r.expected_production_date, r.id, r.name,
        COALESCE(r.current_version, ''), r.expected_production_date
      FROM alert_rules a JOIN recipes r ON r.status = 'Published'
      WHERE a.kind = 'upcoming' AND r.expected_production_date >= ?
        AND date(r.expected_production_date, '-' || a.lead_days || ' days') <= ?`,
    args: [today, today]
  });

  const { rows } = await client.execute({
    sql: `SELECT d.*, a.email, a.kind FROM alert_deliveries d JOIN alert_rules a ON a.id = d.rule_id
      WHERE d.sent_at IS NULL AND (d.retry_after IS NULL OR d.retry_after <= CURRENT_TIMESTAMP)
        AND (a.kind <> 'upcoming' OR EXISTS (
          SELECT 1 FROM recipes r WHERE r.id = d.recipe_id AND r.status = 'Published'
            AND r.expected_production_date = d.production_date AND d.production_date >= ?
        ))
      ORDER BY d.id LIMIT 20`,
    args: [today]
  });
  for (const delivery of rows) {
    const claim = await client.execute({
      sql: `UPDATE alert_deliveries SET retry_after = datetime('now', '+5 minutes')
        WHERE id = ? AND sent_at IS NULL AND (retry_after IS NULL OR retry_after <= CURRENT_TIMESTAMP)`,
      args: [delivery.id]
    });
    if (!claim.rowsAffected) continue;

    const subject = `${LABELS[delivery.kind]} — ${delivery.recipe_name.replace(/[\r\n]+/g, " ")}`;
    const text = [
      `Recipe: ${delivery.recipe_name}`,
      delivery.version && `Version: ${delivery.version}`,
      delivery.production_date && `Production date: ${delivery.production_date}`
    ].filter(Boolean).join("\n");
    try {
      await send({ to: delivery.email, subject, text }, `recipe-alert/${delivery.event_key}/${delivery.rule_id}`);
    } catch (error) {
      console.error("Recipe alert delivery failed", delivery.id, error.message);
      continue;
    }
    await client.execute({
      sql: "UPDATE alert_deliveries SET sent_at = CURRENT_TIMESTAMP WHERE id = ?",
      args: [delivery.id]
    });
  }
}

async function sendEmail(message, key) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": key
    },
    body: JSON.stringify({ from: process.env.ALERT_EMAIL_FROM, ...message }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error(`Email provider returned HTTP ${response.status}`);
}

function startRecipeAlerts() {
  if (!emailConfigured()) return;
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      await deliverAlerts();
    } catch (error) {
      console.error("Recipe alert processing failed", error.message);
    } finally {
      running = false;
    }
  }
  void tick();
  setInterval(tick, 60000).unref();
}

module.exports = { deliverAlerts, emailConfigured, startRecipeAlerts };
