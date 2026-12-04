function mountRecipeCoas(recipeId) {
  const section = document.createElement("section");
  section.className = "section no-print";
  section.innerHTML = `<h2>Certificates of Analysis (COAs)</h2>
    ${recipeId ? `<form class="toolbar">
      <label>COA PDF <input name="coa" type="file" accept=".pdf,application/pdf" required></label>
      <button type="submit">Attach PDF</button>
    </form><div data-coa-list aria-live="polite">Loading COAs…</div>` : "<p>Save this recipe to attach a COA PDF.</p>"}`;
  content.prepend(section);
  if (!recipeId) return;

  const endpoint = `/api/recipes/${encodeURIComponent(recipeId)}/coas`;
  const list = section.querySelector("[data-coa-list]");
  const form = section.querySelector("form");

  function showFiles(files, selectedId) {
    if (!files.length) {
      list.textContent = "No COAs attached.";
      return;
    }
    list.innerHTML = `<div class="toolbar">
      <label>Attached COA <select>${files.map((file) =>
        `<option value="${escapeHtml(file.id)}">${escapeHtml(file.filename)}</option>`).join("")}</select></label>
      <button type="button" title="Print selected COA" aria-label="Print selected COA" disabled><span aria-hidden="true">🖨</span></button>
      <a target="_blank" rel="noopener">Open PDF</a>
    </div>
    <iframe title="Selected COA PDF" width="100%" height="420"></iframe>`;
    const select = list.querySelector("select");
    const print = list.querySelector("button");
    const link = list.querySelector("a");
    const preview = list.querySelector("iframe");
    if (selectedId) select.value = selectedId;

    function loadSelection() {
      print.disabled = true;
      link.href = `${endpoint}/${encodeURIComponent(select.value)}`;
      preview.src = link.href;
    }
    preview.onload = () => { print.disabled = false; };
    select.onchange = loadSelection;
    print.onclick = () => {
      try {
        preview.contentWindow.focus();
        preview.contentWindow.print();
      } catch {
        window.open(link.href, "_blank", "noopener");
        showToast("Use the PDF viewer’s print button.");
      }
    };
    loadSelection();
  }

  async function loadFiles(selectedId) {
    showFiles(await api(endpoint), selectedId);
  }

  bindSubmit(form, async (event) => {
    event.preventDefault();
    const uploaded = await api(endpoint, { method: "POST", body: new FormData(form) });
    form.reset();
    await loadFiles(uploaded.id);
    showToast("COA attached.");
  });
  loadFiles().catch((error) => { list.textContent = error.message; });
}

const recipeAlertLabels = {
  upcoming: "Upcoming recipes",
  changed: "Recipe changes saved",
  published: "Recipe published"
};

async function renderAlerts(selectedEmail = "") {
  const viewRequest = beginView();
  state.view = "alerts";
  setPage("Alerts", "Choose which recipe updates to email and who should receive them.");
  content.textContent = "Loading alerts…";
  const alerts = await api("/api/alerts");
  if (viewRequest !== viewRequestSequence) return;
  content.innerHTML = `
    ${alerts.email_configured ? "" : '<p class="warning">Email delivery is awaiting server setup. You can save recipients and alert rules now.</p>'}
    <section class="section">
      <h2>Add a recipient</h2>
      <form id="alertRecipientForm" class="toolbar">
        <label>Email address <input type="email" name="email" maxlength="254" required></label>
        <button type="submit">Save Recipient</button>
      </form>
    </section>
    <section class="section">
      <h2>Create an alert</h2>
      <form id="alertRuleForm">
        <div class="grid">
          <label>Alert type <select name="kind">
            ${Object.entries(recipeAlertLabels).map(([key, title]) => `<option value="${key}">${title}</option>`).join("")}
          </select></label>
          <label>Recipient <select name="email" required>
            <option value="">Select recipient</option>
            ${alerts.recipients.map(({ email }) => `<option value="${escapeHtml(email)}">${escapeHtml(email)}</option>`).join("")}
          </select></label>
          <label id="alertLeadDays">Days before production
            <input type="number" name="lead_days" min="0" max="365" step="1" value="1" required>
            <span class="helper">Use 0 for the production date. Reminders use published recipes and Central Time.</span>
          </label>
        </div>
        <button class="primary" type="submit" ${alerts.recipients.length ? "" : "disabled"}>Create Alert</button>
      </form>
    </section>
    <section class="section">
      <h2>Active rules</h2>
      ${alerts.rules.length ? `<ul>${alerts.rules.map((rule) => `<li>
        <strong>${recipeAlertLabels[rule.kind]}</strong> · ${escapeHtml(rule.email)}
        ${rule.kind === "upcoming" ? ` · ${rule.lead_days === 0 ? "On the production date" : `${rule.lead_days} ${rule.lead_days === 1 ? "day" : "days"} before production`}` : ""}
        <button type="button" data-remove-alert="${rule.id}" aria-label="Remove ${recipeAlertLabels[rule.kind]} alert for ${escapeHtml(rule.email)}">Remove</button>
      </li>`).join("")}</ul>` : "<p>No alerts configured.</p>"}
    </section>`;

  const recipientForm = content.querySelector("#alertRecipientForm");
  const ruleForm = content.querySelector("#alertRuleForm");
  ruleForm.elements.email.value = selectedEmail;
  const leadDays = ruleForm.elements.lead_days;
  ruleForm.elements.kind.onchange = () => {
    leadDays.disabled = ruleForm.elements.kind.value !== "upcoming";
    leadDays.closest("label").classList.toggle("hidden", leadDays.disabled);
  };
  bindSubmit(recipientForm, async (event) => {
    event.preventDefault();
    const recipient = await api("/api/alerts/recipients", {
      method: "POST", body: Object.fromEntries(new FormData(recipientForm))
    });
    if (viewRequest === viewRequestSequence) await renderAlerts(recipient.email);
  });
  bindSubmit(ruleForm, async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(ruleForm));
    await api("/api/alerts/rules", { method: "POST", body });
    if (viewRequest === viewRequestSequence) await renderAlerts(body.email);
  });
  content.querySelectorAll("[data-remove-alert]").forEach((button) => bindAction(button, async () => {
    await api(`/api/alerts/rules/${button.dataset.removeAlert}`, { method: "DELETE" });
    if (viewRequest === viewRequestSequence) await renderAlerts();
  }));
}
