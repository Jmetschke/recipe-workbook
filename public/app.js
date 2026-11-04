const state = {
  view: "dashboard",
  recipes: [],
  ingredientsMaster: [],
  currentRecipe: null,
  editorMode: "draft",
  importPreview: null,
  selectedImportIndexes: new Set(),
  dashboardWindowStartKey: null,
  selectedDashboardDate: null
};

const content = document.querySelector("#content");
const title = document.querySelector("#pageTitle");
const subtitle = document.querySelector("#pageSubtitle");
const toast = document.querySelector("#toast");
let recipeRequestSequence = 0;
let viewRequestSequence = 0;
let ingredientsRequest = null;
let ingredientsLoaded = false;
let toastTimeout;

function beginView() {
  recipeRequestSequence += 1; // Invalidate search responses belonging to the previous screen.
  return ++viewRequestSequence;
}

function money(value) {
  return `$${Number(value || 0).toFixed(2)}`;
}

function pct(value) {
  return `${(Number(value || 0) * 100).toFixed(2)}%`;
}

function enteredPercent(value) {
  if (value === undefined || value === null || value === "") return "";
  return `${(normalizePercentInput(value) * 100).toFixed(2)}%`;
}

function qty(value) {
  return Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 4 });
}

function yieldDisplay(calculations = {}) {
  const unit = calculations.yield_unit || "units";
  const theoreticalValue = numeric(calculations.theoretical_yield ?? calculations.estimated_yield ?? calculations.total_batch_grams);
  const realValue = calculations.real_yield === undefined || calculations.real_yield === null
    ? theoreticalValue * 0.95
    : numeric(calculations.real_yield);
  return {
    real: `${qty(realValue)} ${unit}`,
    theoretical: `${qty(theoreticalValue)} ${unit}`,
    note: `Real yield is based on 5% loss. Theoretical yield assumes no waste.`
  };
}

function isoToday() {
  return new Date().toISOString().slice(0, 10);
}

function monthKey(dateString = isoToday()) {
  return (dateString || isoToday()).slice(0, 7);
}

function monthLabel(key) {
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function parseLocalDate(dateString = isoToday()) {
  const [year, month, day] = (dateString || isoToday()).slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day);
}

function localDateKey(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join("-");
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function startOfWeek(date = parseLocalDate(isoToday())) {
  const start = new Date(date);
  start.setDate(start.getDate() - start.getDay());
  return start;
}

function shortDateLabel(dateString) {
  return parseLocalDate(dateString).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function batchInputLabel(recipe) {
  if (isResinBlendRecipe(recipe)) return `${qty(recipe.batch_size)} grams / ${escapeHtml(recipe.resin_blend?.jar_count ?? "—")} jars`;
  if (isVapeRecipe(recipe)) return `${qty(recipe.batch_size)} L`;
  return recipe.batch_size_mode === "units"
    ? `${qty(recipe.batch_size)} units`
    : `${qty(recipe.batch_size)} grams`;
}

function numeric(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizePercentInput(value) {
  const parsed = numeric(value);
  return parsed > 1 ? parsed / 100 : parsed;
}

function isVapeRecipe(recipe = state.currentRecipe) {
  return recipe?.recipe_card_type === "Vape";
}

function isDistillateResinBlendRecipe(recipe = state.currentRecipe) {
  return recipe?.recipe_card_type === "Distillate/Resin Blend";
}

function vapeDistillateGrams(recipe = state.currentRecipe) {
  return numeric(recipe?.batch_size) * 1000;
}

function vapeTerpenePercent(recipe = state.currentRecipe) {
  return normalizePercentInput(recipe?.unit_weight);
}

function vapeUnitSize(recipe = state.currentRecipe) {
  const size = numeric(recipe?.vape_unit_size || recipe?.unit_size || recipe?.vape_unit_grams, 1);
  return size > 0 ? size : 1;
}

function normalizeVapeTerpenes(recipe = {}, terpeneTotalGrams = 0, finalBatchGrams = 0) {
  const rows = Array.isArray(recipe.active_additives) ? recipe.active_additives : [];
  return rows.map((row, index) => {
    const sharePercent = normalizePercentInput(row.terpene_share_percent ?? row.recorded_percent ?? row.potency_percent);
    const calculatedGrams = terpeneTotalGrams > 0 && sharePercent > 0 ? terpeneTotalGrams * sharePercent : 0;
    return {
      ...row,
      id: row.id || `terpene-${Date.now()}-${index}`,
      ingredient_name: row.ingredient_name || "",
      ingredient_index: row.ingredient_index ?? "",
      concentration_type: "terpene",
      metrc_number: row.metrc_number || row.metrc || "",
      terpene_share_percent: sharePercent,
      recorded_percent: row.recorded_percent ?? row.potency_percent ?? "",
      potency_percent: row.recorded_percent ?? row.potency_percent ?? "",
      formula_percent: finalBatchGrams > 0 ? calculatedGrams / finalBatchGrams : 0,
      calculated_grams: calculatedGrams,
      potency_fraction: 0,
      physical_mg_per_unit: 0,
      physical_grams_per_unit: 0,
      total_active_mg: 0
    };
  });
}

function isActiveIngredient(item) {
  const name = `${item?.ingredient_name || ""}`.toLowerCase();
  return name.includes("concentrate") || name.includes("isolate") || name.includes("resin") || name.includes("additive") || name.includes("active");
}

function activeIngredientIndex(ingredients = []) {
  const index = ingredients.findIndex(isActiveIngredient);
  return index >= 0 ? index : "";
}

function normalizeActiveAdditivesForCalculation(recipe, ingredients = [], estimatedYield = 0) {
  const rows = Array.isArray(recipe.active_additives) ? recipe.active_additives : [];
  if (isVapeRecipe(recipe)) {
    const distillateGrams = vapeDistillateGrams(recipe);
    const terpenePercent = vapeTerpenePercent(recipe);
    const terpeneTotalGrams = terpenePercent > 0 && terpenePercent < 1 ? (distillateGrams * terpenePercent) / (1 - terpenePercent) : 0;
    return normalizeVapeTerpenes(recipe, terpeneTotalGrams, distillateGrams + terpeneTotalGrams);
  }
  const fallbackTargetMg = numeric(recipe.target_mg_per_unit);
  const fallbackPotency = recipe.potency_percent;
  const fallbackIndex = activeIngredientIndex(ingredients);
  const sourceRows = rows.length
    ? rows
    : fallbackTargetMg || numeric(fallbackPotency)
      ? [{
        ingredient_name: ingredients[fallbackIndex]?.ingredient_name || "",
        ingredient_index: fallbackIndex,
        target_mg_per_unit: fallbackTargetMg,
        potency_percent: fallbackPotency
      }]
      : [];

  const batchSizeInput = numeric(recipe.batch_size);
  const unitWeight = numeric(recipe.unit_weight);
  const batchSizeMode = recipe.batch_size_mode === "units" ? "units" : "grams";
  const totalBatchGrams = batchSizeMode === "units" ? batchSizeInput * unitWeight : batchSizeInput;

  return sourceRows.map((row, index) => {
    const concentrationType = row.concentration_type === "mg_per_unit" || row.concentration_basis === "mg_per_unit" ? "mg_per_unit" : "percent";
    if (concentrationType === "mg_per_unit") {
      const mgPerG = numeric(row.mg_per_g || row.mg_per_gram || row.concentration_mg_per_g);
      const mgPerUnit = row.mg_per_unit === undefined || row.mg_per_unit === null || row.mg_per_unit === ""
        ? numeric(row.target_mg_per_unit)
        : numeric(row.mg_per_unit);
      const gramsPerUnit = numeric(row.grams_per_unit || row.g_per_unit || unitWeight);
      const hasExplicitUnits = !(row.unit_count === undefined || row.unit_count === null || row.unit_count === "" || numeric(row.unit_count) <= 0);
      const explicitUnits = hasExplicitUnits ? numeric(row.unit_count) : 0;
      const unitCount = explicitUnits || (gramsPerUnit > 0 ? totalBatchGrams / gramsPerUnit : estimatedYield);
      const totalActiveMg = unitCount > 0 && mgPerUnit > 0 ? unitCount * mgPerUnit : 0;
      const calculatedGrams = mgPerG > 0 && totalActiveMg > 0 ? totalActiveMg / mgPerG : 0;
      const physicalGramsPerUnit = unitCount > 0 ? calculatedGrams / unitCount : 0;
      const physicalMgPerUnit = physicalGramsPerUnit * 1000;
      return {
        ...row,
        id: row.id || `additive-${Date.now()}-${index}`,
        ingredient_name: row.ingredient_name || "",
        ingredient_index: row.ingredient_index ?? "",
        concentration_type: "mg_per_unit",
        metrc_number: row.metrc_number || row.metrc || "",
        mg_per_g: mgPerG || "",
        mg_per_unit: mgPerUnit || "",
        target_mg_per_unit: mgPerUnit || "",
        grams_per_unit: gramsPerUnit || "",
        unit_count: hasExplicitUnits ? unitCount : "",
        calculated_unit_count: unitCount || "",
        total_active_mg: totalActiveMg,
        potency_percent: row.potency_percent || "",
        potency_fraction: 0,
        physical_mg_per_unit: physicalMgPerUnit,
        physical_grams_per_unit: physicalGramsPerUnit,
        calculated_grams: calculatedGrams
      };
    }

    const oldPercentOfActive = row.percent_of_active === undefined || row.percent_of_active === null || row.percent_of_active === ""
      ? 100
      : numeric(row.percent_of_active, 100);
    const targetMg = row.target_mg_per_unit === undefined || row.target_mg_per_unit === null || row.target_mg_per_unit === ""
      ? fallbackTargetMg * (oldPercentOfActive / 100)
      : numeric(row.target_mg_per_unit);
    const potencyInput = row.potency_percent === undefined || row.potency_percent === null || row.potency_percent === ""
      ? fallbackPotency
      : row.potency_percent;
    const potencyFraction = normalizePercentInput(potencyInput);
    const physicalMgPerUnit = potencyFraction > 0 && targetMg > 0 ? targetMg / potencyFraction : 0;
    const physicalGramsPerUnit = physicalMgPerUnit / 1000;
    const calculatedGrams = physicalGramsPerUnit > 0 && estimatedYield > 0 ? physicalGramsPerUnit * estimatedYield : 0;
    return {
      ...row,
      id: row.id || `additive-${Date.now()}-${index}`,
      ingredient_name: row.ingredient_name || "",
      ingredient_index: row.ingredient_index ?? "",
      concentration_type: "percent",
      metrc_number: row.metrc_number || row.metrc || "",
      target_mg_per_unit: targetMg,
      potency_percent: potencyInput || "",
      mg_per_unit: row.mg_per_unit || "",
      mg_per_g: row.mg_per_g || "",
      grams_per_unit: row.grams_per_unit || "",
      unit_count: row.unit_count || "",
      calculated_unit_count: row.unit_count || estimatedYield || "",
      total_active_mg: targetMg > 0 && estimatedYield > 0 ? targetMg * estimatedYield : 0,
      potency_fraction: potencyFraction,
      physical_mg_per_unit: physicalMgPerUnit,
      physical_grams_per_unit: physicalGramsPerUnit,
      calculated_grams: calculatedGrams
    };
  });
}

function calculateClientRecipe(recipe) {
  if (isResinBlendRecipe(recipe)) return ResinBlend.calculate(recipe);
  const ingredients = recipe.ingredients || [];
  const batchSizeInput = numeric(recipe.batch_size);
  const unitWeight = numeric(recipe.unit_weight);
  const blendStartingDistillatePercent = isDistillateResinBlendRecipe(recipe) ? normalizePercentInput(recipe.potency_percent) : 0;
  const blendGoalDistillatePercent = isDistillateResinBlendRecipe(recipe) ? normalizePercentInput(recipe.target_mg_per_unit) : 0;
  const blendResinNeeded = blendStartingDistillatePercent > 0 && blendGoalDistillatePercent > 0 && blendGoalDistillatePercent < blendStartingDistillatePercent
    ? (batchSizeInput * blendStartingDistillatePercent / blendGoalDistillatePercent) - batchSizeInput
    : 0;
  const blendFinalBatchGrams = batchSizeInput + blendResinNeeded;
  const batchSizeMode = isVapeRecipe(recipe) ? "liters" : recipe.batch_size_mode === "units" ? "units" : "grams";
  const distillateGrams = isVapeRecipe(recipe) ? vapeDistillateGrams(recipe) : 0;
  const terpenePercent = isVapeRecipe(recipe) ? vapeTerpenePercent(recipe) : 0;
  const terpeneTotalGrams = isVapeRecipe(recipe) && terpenePercent > 0 && terpenePercent < 1
    ? (distillateGrams * terpenePercent) / (1 - terpenePercent)
    : 0;
  const vapeFinalBatchGrams = distillateGrams + terpeneTotalGrams;
  const totalBatchGrams = isVapeRecipe(recipe)
    ? vapeFinalBatchGrams
    : isDistillateResinBlendRecipe(recipe)
      ? blendFinalBatchGrams
      : batchSizeMode === "units" ? batchSizeInput * unitWeight : batchSizeInput;
  const formulaTotal = ingredients.reduce((sum, item) => sum + numeric(item.formula_qty), 0);
  const estimatedYield = isVapeRecipe(recipe) ? totalBatchGrams / vapeUnitSize(recipe) : batchSizeMode === "units" ? batchSizeInput : unitWeight > 0 ? totalBatchGrams / unitWeight : 0;
  const vapeTerpenes = isVapeRecipe(recipe) ? normalizeVapeTerpenes(recipe, terpeneTotalGrams, vapeFinalBatchGrams) : [];
  const terpeneByIndex = new Map();
  vapeTerpenes.forEach((row) => {
    const index = Number(row.ingredient_index);
    if (Number.isFinite(index)) terpeneByIndex.set(index, numeric(terpeneByIndex.get(index)) + numeric(row.calculated_grams));
  });

  const normalizedIngredients = ingredients.map((item, index) => {
    if (isVapeRecipe(recipe)) {
      const matchedTerpeneGrams = terpeneByIndex.has(index) ? numeric(terpeneByIndex.get(index)) : null;
      const batchQty = index === 0
        ? distillateGrams
        : matchedTerpeneGrams !== null
          ? matchedTerpeneGrams
          : numeric(item.batch_qty);
      const formulaPercent = totalBatchGrams > 0 ? batchQty / totalBatchGrams : 0;
      return {
        ...item,
        formula_qty: batchQty,
        formula_percent: formulaPercent,
        batch_qty: batchQty,
        unit: "grams"
      };
    }
    if (isDistillateResinBlendRecipe(recipe)) {
      const batchQty = index === 0 ? batchSizeInput : index === 1 ? blendResinNeeded : numeric(item.batch_qty);
      return {
        ...item,
        formula_qty: batchQty,
        formula_percent: totalBatchGrams > 0 ? batchQty / totalBatchGrams : 0,
        batch_qty: batchQty,
        unit: "grams"
      };
    }
    const hasPercent = item.formula_percent !== undefined && item.formula_percent !== null && item.formula_percent !== "";
    const formulaPercent = hasPercent
      ? normalizePercentInput(item.formula_percent)
      : formulaTotal > 0
        ? numeric(item.formula_qty) / formulaTotal
        : 0;
    const batchQty = formulaPercent * totalBatchGrams;
    return {
      ...item,
      formula_qty: numeric(item.formula_qty),
      formula_percent: formulaPercent,
      batch_qty: batchQty
    };
  });

  const percentTotal = normalizedIngredients.reduce((sum, item) => sum + numeric(item.formula_percent), 0);
  const batchTotal = normalizedIngredients.reduce((sum, item) => sum + numeric(item.batch_qty), 0);
  const normalizedFormulaTotal = normalizedIngredients.reduce((sum, item) => sum + numeric(item.formula_qty), 0);
  const activeAdditives = isVapeRecipe(recipe)
    ? vapeTerpenes
    : isDistillateResinBlendRecipe(recipe)
      ? []
      : normalizeActiveAdditivesForCalculation(recipe, normalizedIngredients, estimatedYield);
  const activeMassPerUnitMg = activeAdditives.reduce((sum, row) => sum + numeric(row.physical_mg_per_unit), 0);
  const activeMassPerUnitGrams = activeAdditives.reduce((sum, row) => sum + numeric(row.physical_grams_per_unit), 0);
  const activeIngredientGrams = activeAdditives.reduce((sum, row) => sum + numeric(row.calculated_grams), 0);
  const yieldLossPercent = 0.05;
  const theoreticalYield = estimatedYield || totalBatchGrams;
  const yieldUnit = isVapeRecipe(recipe) ? `${vapeUnitSize(recipe)}g units` : estimatedYield > 0 ? "units" : "grams";
  const realYield = theoreticalYield * (1 - yieldLossPercent);
  const theoreticalBatchGrams = totalBatchGrams;
  const realBatchGrams = totalBatchGrams * (1 - yieldLossPercent);
  const warnings = [];

  if (Math.abs(percentTotal - 1) > 0.005) {
    warnings.push(`Formula percentages total ${(percentTotal * 100).toFixed(2)}%, not 100%.`);
  }

  if (!isVapeRecipe(recipe) && !isDistillateResinBlendRecipe(recipe)) {
    normalizedIngredients.forEach((item) => {
      const name = `${item.ingredient_name || ""}`.toLowerCase();
      if ((name.includes("additive") || name.includes("concentrate") || name.includes("active")) && item.formula_percent * 100 > 4) {
        warnings.push(`${item.ingredient_name || "Additive"} is ${(item.formula_percent * 100).toFixed(2)}%, above the 4% additive limit.`);
      }
    });
  }

  return {
    formula_total: normalizedFormulaTotal,
    percent_total: percentTotal,
    total_batch_grams: totalBatchGrams,
    batch_size_mode: batchSizeMode,
    batch_total: batchTotal,
    estimated_yield: estimatedYield,
    theoretical_yield: theoreticalYield,
    real_yield: realYield,
    yield_unit: yieldUnit,
    yield_loss_percent: yieldLossPercent,
    theoretical_batch_grams: theoreticalBatchGrams,
    real_batch_grams: realBatchGrams,
    vape_unit_size: isVapeRecipe(recipe) ? vapeUnitSize(recipe) : 0,
    distillate_grams: distillateGrams,
    terpene_percent: terpenePercent,
    terpene_total_grams: terpeneTotalGrams,
    final_batch_grams: isVapeRecipe(recipe) ? vapeFinalBatchGrams : totalBatchGrams,
    blend_starting_grams: isDistillateResinBlendRecipe(recipe) ? batchSizeInput : 0,
    blend_starting_distillate_percent: blendStartingDistillatePercent,
    blend_starting_resin_percent: isDistillateResinBlendRecipe(recipe) ? Math.max(1 - blendStartingDistillatePercent, 0) : 0,
    blend_goal_distillate_percent: blendGoalDistillatePercent,
    blend_resin_needed_grams: blendResinNeeded,
    active_ingredient_grams: activeIngredientGrams,
    total_active_additive_grams: activeIngredientGrams,
    active_mass_per_unit_mg: activeMassPerUnitMg,
    active_mass_per_unit_grams: activeMassPerUnitGrams,
    potency_fraction: activeAdditives[0]?.potency_fraction || 0,
    active_additives: activeAdditives,
    additive_limit_percent: 4,
    warnings,
    ingredients: normalizedIngredients
  };
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.remove("hidden");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toast.classList.add("hidden"), 5000);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    cache: "no-store",
    headers: options.body instanceof FormData ? undefined : { "Content-Type": "application/json" },
    ...options,
    body: options.body instanceof FormData ? options.body : options.body ? JSON.stringify(options.body) : undefined
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

function setPage(name, help) {
  title.textContent = name;
  subtitle.textContent = help;
  document.querySelectorAll(".nav").forEach((button) => button.classList.toggle("active", button.dataset.view === state.view));
}

async function loadRecipes(params = {}) {
  const query = new URLSearchParams(params).toString();
  const sequence = ++recipeRequestSequence;
  const recipes = await api(`/api/recipes${query ? `?${query}` : ""}`);
  if (sequence !== recipeRequestSequence) return false;
  state.recipes = recipes;
  return true;
}

function debounce(callback, delay = 250) {
  let timeout;
  return (...args) => {
    window.clearTimeout(timeout);
    timeout = window.setTimeout(() => Promise.resolve(callback(...args)).catch((error) => showToast(error.message)), delay);
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function loadIngredientsMaster(force = false) {
  if (!force && ingredientsLoaded) return state.ingredientsMaster;
  if (!ingredientsRequest) {
    ingredientsRequest = api("/api/ingredients").then((ingredients) => {
      state.ingredientsMaster = ingredients;
      ingredientsLoaded = true;
      return ingredients;
    }).finally(() => { ingredientsRequest = null; });
  }
  return ingredientsRequest;
}

function ingredientOptionsMarkup() {
  return `<datalist id="ingredientOptions">${state.ingredientsMaster.map((item) => {
    const conversion = Number(item.grams_conversion || item.default_grams_conversion || 0);
    const labelParts = [
      item.ingredient_type,
      item.unit_of_measure,
      conversion > 0 ? `${qty(conversion)}g` : "",
      item.default_vendor,
      item.source
    ].filter(Boolean);
    const label = labelParts.length ? ` label="${escapeHtml(labelParts.join(" - "))}"` : "";
    return `<option value="${escapeHtml(item.ingredient_name)}"${label}></option>`;
  }).join("")}</datalist>`;
}

function masterIngredientByName(name) {
  const normalized = String(name || "").trim().toLowerCase();
  return state.ingredientsMaster.find((item) => item.ingredient_name.toLowerCase() === normalized);
}

function ingredientNameOptions(value = "") {
  const current = String(value || "").trim();
  const hasCurrent = !current || state.ingredientsMaster.some((item) => item.ingredient_name === current);
  const currentOption = hasCurrent ? "" : `<option value="${escapeHtml(current)}" selected>${escapeHtml(current)} (not in master list)</option>`;
  return `
    <option value="" ${current ? "" : "selected"}></option>
    ${currentOption}
    ${state.ingredientsMaster.map((item) => {
      const conversion = Number(item.grams_conversion || item.default_grams_conversion || 0);
      const details = [
        item.ingredient_type,
        item.unit_of_measure,
        conversion > 0 ? `${qty(conversion)}g` : ""
      ].filter(Boolean).join(" - ");
      const selected = item.ingredient_name === current ? " selected" : "";
      return `<option value="${escapeHtml(item.ingredient_name)}"${selected}>${escapeHtml(details ? `${item.ingredient_name} (${details})` : item.ingredient_name)}</option>`;
    }).join("")}
  `;
}

function typeOptions(value = "") {
  return ["", "SB", "Hijnx", "Hijnx/Topicals", "Topicals"].map((option) => (
    `<option value="${option}" ${option === value ? "selected" : ""}>${option}</option>`
  )).join("");
}

function applyMasterIngredientDefaults(ingredient, master) {
  if (!ingredient || !master) return;
  if (master.ingredient_type) ingredient.ingredient_type = master.ingredient_type;
  const recipeUnit = master.default_unit && !/\d|pail|bag|box|bottle|jug|bucket|package|gallon|pouch|ct/i.test(master.default_unit)
    ? master.default_unit
    : "grams";
  if (recipeUnit && (!ingredient.unit || ingredient.unit === "grams")) {
    ingredient.unit = recipeUnit;
  }
}

function suggestNextVersion(version) {
  const value = String(version || "").trim();
  const whole = value.match(/^v?(\d+)$/i);
  if (whole) return `v${Number(whole[1]) + 1}`;
  const dotted = value.match(/^v?(\d+)\.(\d+)$/i);
  if (dotted) return `v${dotted[1]}.${Number(dotted[2]) + 1}`;
  return value || "v1";
}

function templateConflict(name, version, recipes = []) {
  const wantedName = String(name || "").trim().toLowerCase();
  const wantedVersion = String(version || "").trim().toLowerCase();
  return recipes.some((recipe) => recipe.status === "Template"
    && String(recipe.name || "").trim().toLowerCase() === wantedName
    && String(recipe.current_version || "").trim().toLowerCase() === wantedVersion);
}

async function promptTemplateIdentity(source) {
  await loadRecipes({});
  let name = window.prompt("Template name", `${source.name || "Untitled Recipe"} Template`);
  if (name === null) return null;
  name = name.trim() || `${source.name || "Untitled Recipe"} Template`;
  let version = window.prompt("Template version", source.current_version || "v1");
  if (version === null) return null;
  version = version.trim() || source.current_version || "v1";

  while (templateConflict(name, version, state.recipes)) {
    showToast("A template with that name and version already exists.");
    const nextName = window.prompt("Template name already exists for that version. Enter a new template name.", name);
    if (nextName === null) return null;
    name = nextName.trim() || name;
    const nextVersion = window.prompt("Enter a new template version.", suggestNextVersion(version));
    if (nextVersion === null) return null;
    version = nextVersion.trim() || suggestNextVersion(version);
  }

  return { name, version };
}

function statusBadge(recipe) {
  if (recipe.status === "Published" && recipe.has_unpublished_changes) return '<span class="badge Unpublished">Unpublished Changes</span>';
  return `<span class="badge ${recipe.status}">${recipe.status}</span>`;
}

function recipeCards(recipes) {
  if (!recipes.length) return "<p>No recipes found.</p>";
  return `<div class="cards">${recipes.map((recipe) => `
    <article class="recipe-card">
      <div class="card-header">
        <h3>${recipe.name}</h3>
        ${statusBadge(recipe)}
      </div>
      <p>${recipe.recipe_card_type || "Edible/Topical"} • ${recipe.product_type || "No product type"} ${recipe.flavor ? `• ${recipe.flavor}` : ""}</p>
      <p>Version ${recipe.current_version || "unpublished"} • Batch ${batchInputLabel(recipe)}</p>
      ${recipe.expected_production_date ? `<p>Production ${recipe.expected_production_date}</p>` : ""}
      <div class="toolbar">
        <button data-open="${recipe.id}">Open</button>
        ${recipe.status === "Published" && recipe.current_version ? `<button data-print-card="${recipe.id}" class="primary">Printable Card</button>` : ""}
        ${recipe.status === "Published" ? `<button data-unpublish-card="${recipe.id}">Unpublish</button>` : ""}
        ${recipe.status === "Template" ? `<button data-export-template="${recipe.id}">Export Template</button>` : ""}
        <button data-duplicate="${recipe.id}">Duplicate</button>
        <button data-duplicate-new="${recipe.id}" title="Duplicate and Start New Recipe">Start New Recipe</button>
        ${recipe.status === "Archived" ? "" : `<button data-archive-card="${recipe.id}" class="danger">Archive</button>`}
        <button data-delete-card="${recipe.id}" class="danger">Delete</button>
      </div>
    </article>
  `).join("")}</div>`;
}

function recipeSections(recipes, filter = "All") {
  if (filter === "Draft") return recipeCards(recipes.filter((recipe) => recipe.status === "Draft"));
  if (filter !== "All") return recipeCards(recipes);
  const templates = recipes.filter((recipe) => recipe.status === "Template");
  const drafts = recipes.filter((recipe) => recipe.status === "Draft");
  const published = recipes.filter((recipe) => recipe.status === "Published");
  return `
    <section class="recipe-list-section">
      <h2>Templates</h2>
      ${recipeCards(templates)}
    </section>
    <section class="recipe-list-section">
      <h2>Draft Recipes</h2>
      ${recipeCards(drafts)}
    </section>
    <section class="recipe-list-section">
      <h2>Published Recipes</h2>
      ${recipeCards(published)}
    </section>
  `;
}

function dashboardTemplateImportMarkup() {
  return `
    <section class="recipe-list-section template-import-section">
      <div class="section-header">
        <div>
          <h2>Import Template</h2>
          <p class="helper">Import an exported template file from another version or installation of Recipe Manager.</p>
        </div>
      </div>
      <form id="dashboardTemplateImportForm" class="toolbar">
        <input type="file" name="template" accept=".json,.recipe-template,.recipe-template.json,application/json" required>
        <button class="primary" type="submit">Import Template File</button>
      </form>
      <p class="helper">Choose a <strong>.recipe-template.json</strong> file created with Export Template.</p>
    </section>
  `;
}

function bindDashboardTemplateImport() {
  bindSubmit(content.querySelector("#dashboardTemplateImportForm"), async (event) => {
    event.preventDefault();
    const submitButton = event.currentTarget.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    try {
      const form = new FormData(event.currentTarget);
      const template = await api("/api/templates/import", { method: "POST", body: form });
      showToast(`${template.name} imported as a template.`);
      renderDashboard("Template");
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });
}

async function renderDashboard(filter = "All") {
  const viewRequest = beginView();
  state.view = filter === "Template" ? "templates" : filter === "Draft" ? "drafts" : filter === "Archived" ? "archived" : "dashboard";
  if (filter === "All") state.dashboardWindowStartKey = localDateKey(startOfWeek());
  const pageName = filter === "Template" ? "Templates" : filter === "Draft" ? "Draft Recipes" : filter === "Archived" ? "Archived Recipes" : "Dashboard";
  const pageHelp = filter === "Archived"
    ? "Archived recipes are kept out of active production views but can still be opened or deleted."
    : filter === "Template"
      ? "Template recipes stay formula-locked and can be duplicated into production drafts."
    : "Search and manage recipe drafts, published formulas, and archived records.";
  setPage(pageName, pageHelp);
  if (!await loadRecipes(filter === "All" ? {} : { status: filter }) || viewRequest !== viewRequestSequence) return;
  const visibleRecipes = filter === "All" ? state.recipes.filter((recipe) => recipe.status !== "Archived") : state.recipes;
  content.innerHTML = `
    <section class="section">
      <div class="toolbar">
        <div class="grid">
          <label>Search
            <input id="searchInput" placeholder="Name, product type, flavor, version, or date">
          </label>
          <label>Status
            <select id="statusFilter">
              ${["All", "Template", "Draft", "Published", "Archived"].map((item) => `<option ${item === filter ? "selected" : ""}>${item}</option>`).join("")}
            </select>
          </label>
        </div>
      </div>
      ${filter === "All" ? renderDashboardMiniCalendar(visibleRecipes) : ""}
      ${filter === "All" || filter === "Template" ? dashboardTemplateImportMarkup() : ""}
      <div id="recipeList">${recipeSections(visibleRecipes, filter)}</div>
    </section>
  `;
  content.querySelector("#searchInput").addEventListener("input", debounce(async (event) => {
    const searchInput = event.target;
    if (!searchInput.isConnected || viewRequest !== viewRequestSequence) return;
    const loaded = await loadRecipes({ q: searchInput.value, status: content.querySelector("#statusFilter").value });
    if (!loaded) return;
    if (!searchInput.isConnected) return;
    const currentFilter = content.querySelector("#statusFilter").value;
    const nextVisibleRecipes = currentFilter === "All" ? state.recipes.filter((recipe) => recipe.status !== "Archived") : state.recipes;
    const miniCalendar = content.querySelector("#dashboardMiniCalendar");
    if (miniCalendar) miniCalendar.outerHTML = renderDashboardMiniCalendar(nextVisibleRecipes);
    content.querySelector("#recipeList").innerHTML = recipeSections(nextVisibleRecipes, currentFilter);
    bindRecipeListButtons();
  }));
  bindAction(content.querySelector("#statusFilter"), (event) => renderDashboard(event.target.value), "change");
  bindDashboardTemplateImport();
  bindRecipeListButtons();
}

function renderDashboardMiniCalendar(recipes = []) {
  const published = recipes.filter((recipe) => recipe.status === "Published");
  const windowStart = parseLocalDate(state.dashboardWindowStartKey || localDateKey(startOfWeek()));
  const windowEnd = addDays(windowStart, 27);
  const windowStartKey = localDateKey(windowStart);
  const windowEndKey = localDateKey(windowEnd);
  const byDate = new Map();
  published.forEach((recipe) => {
    const date = recipe.expected_production_date || recipe.updated_at?.slice(0, 10) || isoToday();
    if (date < windowStartKey || date > windowEndKey) return;
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push(recipe);
  });
  const cells = [];
  for (let dayOffset = 0; dayOffset < 28; dayOffset += 1) {
    const date = localDateKey(addDays(windowStart, dayOffset));
    const dayRecipes = byDate.get(date) || [];
    const selected = state.selectedDashboardDate === date;
    cells.push(`
      <div class="mini-calendar-cell ${selected ? "selected" : ""}" data-dashboard-calendar-day="${date}" role="button" tabindex="0" aria-label="Show all recipes for ${shortDateLabel(date)}" aria-pressed="${selected}">
        <div class="calendar-day">${shortDateLabel(date)}</div>
        ${dayRecipes.slice(0, 2).map((recipe) => `<button class="mini-calendar-recipe" data-mini-card-recipe="${recipe.id}" draggable="true" title="Open ${escapeHtml(recipe.name)} or drag to reschedule">${escapeHtml(recipe.name)}</button>`).join("")}
        ${dayRecipes.length > 2 ? `<button class="calendar-more" data-dashboard-calendar-more="${date}">+${dayRecipes.length - 2} more</button>` : ""}
      </div>
    `);
  }
  const selectedRecipes = state.selectedDashboardDate ? byDate.get(state.selectedDashboardDate) || [] : [];
  const selectedDay = state.selectedDashboardDate && state.selectedDashboardDate >= windowStartKey && state.selectedDashboardDate <= windowEndKey
    ? `
      <div class="dashboard-day-details">
        <div class="section-header">
          <h3>${shortDateLabel(state.selectedDashboardDate)}</h3>
          <span class="helper">${selectedRecipes.length} published recipe${selectedRecipes.length === 1 ? "" : "s"}</span>
        </div>
        ${selectedRecipes.length
          ? `<div class="dashboard-day-recipes">${selectedRecipes.map((recipe) => `
              <button class="calendar-recipe" data-mini-card-recipe="${recipe.id}" draggable="true" title="Open ${escapeHtml(recipe.name)} or drag to reschedule">
                <strong>${escapeHtml(recipe.name)}</strong>
                <span>${escapeHtml(recipe.current_version || "")}</span>
              </button>
            `).join("")}</div>`
          : '<p class="helper">No published recipes scheduled for this day.</p>'}
      </div>
    `
    : "";
  return `
    <section class="mini-calendar-section" id="dashboardMiniCalendar">
      <div class="section-header">
        <div>
          <h2>Published Production Calendar</h2>
          <p class="helper">Four-week production window: ${shortDateLabel(windowStartKey)} to ${shortDateLabel(windowEndKey)}. Drag a recipe to a new day to reschedule it.</p>
        </div>
        <div class="toolbar mini-calendar-controls">
          <button data-dashboard-calendar-shift="-14">Back 2 Weeks</button>
          <button data-dashboard-calendar-current>Current 4 Weeks</button>
          <button data-dashboard-calendar-shift="14">Forward 2 Weeks</button>
          <button data-view-full-calendar>View Full Calendar</button>
        </div>
      </div>
      <div class="mini-calendar-grid">${cells.join("")}</div>
      ${selectedDay}
    </section>
  `;
}

function dashboardCalendarRecipes() {
  return state.recipes.filter((recipe) => recipe.status !== "Archived");
}

function refreshDashboardMiniCalendar() {
  const miniCalendar = content.querySelector("#dashboardMiniCalendar");
  if (!miniCalendar) return;
  miniCalendar.outerHTML = renderDashboardMiniCalendar(dashboardCalendarRecipes());
  bindMiniCalendarButtons();
}

function bindMiniCalendarButtons() {
  content.querySelectorAll("[data-mini-card-recipe]").forEach((button) => bindAction(button, () => renderCards(button.dataset.miniCardRecipe)));
  content.querySelectorAll("[data-dashboard-calendar-day]").forEach((cell) => {
    const selectDay = () => {
      state.selectedDashboardDate = cell.dataset.dashboardCalendarDay;
      refreshDashboardMiniCalendar();
    };
    bindAction(cell, (event) => {
      if (event.target.closest("[data-mini-card-recipe]")) return;
      selectDay();
    });
    cell.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      selectDay();
    });
  });
  bindAction(content.querySelector("[data-view-full-calendar]"), () => renderCards());
  content.querySelectorAll("[data-dashboard-calendar-shift]").forEach((button) => bindAction(button, () => {
    const start = parseLocalDate(state.dashboardWindowStartKey || localDateKey(startOfWeek()));
    state.dashboardWindowStartKey = localDateKey(addDays(start, Number(button.dataset.dashboardCalendarShift)));
    refreshDashboardMiniCalendar();
  }));
  bindAction(content.querySelector("[data-dashboard-calendar-current]"), () => {
    state.dashboardWindowStartKey = localDateKey(startOfWeek());
    refreshDashboardMiniCalendar();
  });
  bindCalendarDragAndDrop({
    cardSelector: "[data-mini-card-recipe]",
    cellSelector: "[data-dashboard-calendar-day]",
    recipeIdAttribute: "miniCardRecipe",
    dateAttribute: "dashboardCalendarDay",
    afterMove: refreshDashboardMiniCalendar
  });
}

async function reschedulePublishedRecipe(recipeId, date) {
  const updated = await api(`/api/recipes/${recipeId}/production-date`, {
    method: "PATCH",
    body: { expected_production_date: date }
  });
  state.recipes = state.recipes.map((recipe) => recipe.id === updated.id ? updated : recipe);
  showToast(`${updated.name} rescheduled to ${shortDateLabel(date)}.`);
  return updated;
}

function bindCalendarDragAndDrop({ cardSelector, cellSelector, recipeIdAttribute, dateAttribute, afterMove }) {
  let draggedCard = null;
  content.querySelectorAll(cardSelector).forEach((card) => {
    card.addEventListener("dragstart", (event) => {
      draggedCard = card;
      card.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", card.dataset[recipeIdAttribute]);
    });
    card.addEventListener("dragend", () => {
      draggedCard = null;
      card.classList.remove("dragging");
      content.querySelectorAll(`${cellSelector}.drag-over`).forEach((cell) => cell.classList.remove("drag-over"));
    });
  });
  content.querySelectorAll(cellSelector).forEach((cell) => {
    cell.addEventListener("dragover", (event) => {
      if (!draggedCard) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      cell.classList.add("drag-over");
    });
    cell.addEventListener("dragleave", (event) => {
      if (!cell.contains(event.relatedTarget)) cell.classList.remove("drag-over");
    });
    cell.addEventListener("drop", async (event) => {
      event.preventDefault();
      cell.classList.remove("drag-over");
      const recipeId = Number(event.dataTransfer.getData("text/plain"));
      const date = cell.dataset[dateAttribute];
      const recipe = state.recipes.find((item) => item.id === recipeId);
      if (!recipe || !date || recipe.expected_production_date === date) return;
      try {
        await reschedulePublishedRecipe(recipeId, date);
        if (cell.isConnected) await afterMove(date);
      } catch (error) {
        showToast(error.message);
      }
    });
  });
}

async function unpublishRecipeFromUi(recipeId, after = "Draft") {
  const viewRequest = viewRequestSequence;
  if (!window.confirm("Unpublish this recipe and return it to Drafts for editing? Published version history will remain saved.")) return;
  const draft = await api(`/api/recipes/${recipeId}/unpublish`, { method: "POST", body: {} });
  if (viewRequest !== viewRequestSequence) return;
  state.recipes = state.recipes.filter((recipe) => recipe.id !== draft.id).concat(draft);
  showToast("Recipe moved back to Drafts.");
  if (after === "cards") return renderCards();
  return renderEditor(draft.id, draft, "draft");
}

function openRecipeCopy(source, startNew = false) {
  const copy = structuredClone(source);
  delete copy.id;
  copy.status = "Draft";
  copy.current_version = suggestNextVersion(source.current_version);
  copy.has_unpublished_changes = false;
  copy.copied_from_recipe_id = source.id || source.copied_from_recipe_id || null;
  copy.copy_lock_formula = !startNew;
  copy.is_new_recipe_duplicate = startNew;
  for (const row of [...(copy.ingredients || []), ...(copy.steps || [])]) {
    delete row.id;
    delete row.recipe_id;
  }
  showToast("Copy opened. Select Save as New Document to keep it.");
  return renderEditor(null, copy, "draft");
}

function bindRecipeListButtons() {
  const listRequest = viewRequestSequence;
  content.querySelectorAll("[data-open]").forEach((button) => bindAction(button, () => renderEditor(button.dataset.open)));
  content.querySelectorAll("[data-print-card]").forEach((button) => bindAction(button, () => renderCards(button.dataset.printCard)));
  content.querySelectorAll("[data-unpublish-card]").forEach((button) => bindAction(button, () => unpublishRecipeFromUi(button.dataset.unpublishCard)));
  content.querySelectorAll("[data-export-template]").forEach((button) => bindAction(button, () => {
    window.location.href = `/api/recipes/${button.dataset.exportTemplate}/template-export`;
  }));
  bindMiniCalendarButtons();
  content.querySelectorAll("[data-duplicate]").forEach((button) => bindAction(button, async () => {
    const source = await api(`/api/recipes/${button.dataset.duplicate}`);
    if (listRequest !== viewRequestSequence) return;
    return openRecipeCopy(source);
  }));
  content.querySelectorAll("[data-duplicate-new]").forEach((button) => bindAction(button, async () => {
    const source = await api(`/api/recipes/${button.dataset.duplicateNew}`);
    if (listRequest !== viewRequestSequence) return;
    return openRecipeCopy(source, true);
  }));
  content.querySelectorAll("[data-archive-card]").forEach((button) => bindAction(button, async () => {
    if (!window.confirm("Archive this recipe?")) return;
    await api(`/api/recipes/${button.dataset.archiveCard}/archive`, { method: "PATCH", body: {} });
    showToast("Recipe archived.");
    return renderDashboard(state.view === "archived" ? "Archived" : content.querySelector("#statusFilter")?.value || "All");
  }));
  content.querySelectorAll("[data-delete-card]").forEach((button) => bindAction(button, async () => {
    if (!window.confirm("Delete this recipe and any published versions?")) return;
    await api(`/api/recipes/${button.dataset.deleteCard}`, { method: "DELETE" });
    showToast("Recipe deleted.");
    return renderDashboard(state.view === "archived" ? "Archived" : content.querySelector("#statusFilter")?.value || "All");
  }));
}

function vapeDistillateIngredient(liters = 0) {
  return {
    ingredient_type: "SB",
    ingredient_name: "Concentrate - THC Distillate",
    unit: "grams",
    formula_qty: numeric(liters) * 1000,
    formula_percent: numeric(liters) > 0 ? 1 : 0,
    batch_qty: numeric(liters) * 1000,
    notes: "Vape distillate base"
  };
}

function blankRecipe(recipeCardType = "Edible/Topical") {
  if (recipeCardType === ResinBlend.TYPE) return {
    ...blankRecipe(), name: "Untitled Resin Blend", recipe_card_type: ResinBlend.TYPE,
    product_type: "Resin Blend", resin_blend: { jar_count: 1, terpene_mode: "target", target_terpene_percent: "",
      oils: ["distillate", "resin"].map((kind) => ({ kind, name: "", grams: "", potency_percent: "", terpene_percent: "", metrc_number: "" })), terpenes: [] }
  };
  const vape = recipeCardType === "Vape";
  const blend = recipeCardType === "Distillate/Resin Blend";
  return {
    name: vape ? "Untitled Vape Recipe" : blend ? "Untitled Distillate/Resin Blend" : "Untitled Recipe",
    recipe_card_type: vape ? "Vape" : blend ? "Distillate/Resin Blend" : "Edible/Topical",
    product_type: vape ? "Vape" : blend ? "Distillate/Resin Blend" : "",
    flavor: "",
    status: "Draft",
    current_version: "v1",
    batch_size: 0,
    batch_size_mode: vape ? "liters" : "grams",
    batch_unit: vape ? "L" : "grams",
    unit_weight: 0,
    unit_weight_unit: vape ? "%" : "grams",
    vape_unit_size: vape ? 1 : 0,
    target_mg_per_unit: blend ? 50 : 0,
    potency_percent: blend ? 70 : 0,
    expected_production_date: "",
    copy_lock_formula: false,
    active_additives: [],
    notes: [],
    ingredients: vape ? [vapeDistillateIngredient(0)] : blend ? [
      { ingredient_type: "SB", ingredient_name: "Starting Distillate/Resin Blend", unit: "grams", formula_qty: 0, formula_percent: 0, batch_qty: 0, notes: "Starting blend" },
      { ingredient_type: "SB", ingredient_name: "Live Resin", unit: "grams", formula_qty: 0, formula_percent: 0, batch_qty: 0, notes: "Calculated live resin addition" }
    ] : [],
    steps: []
  };
}

async function renderNewRecipeChoice() {
  beginView();
  state.view = "new-recipe";
  setPage("New Recipe", "Choose the recipe card type before building the formula.");
  content.innerHTML = `
    <section class="section">
      <div class="cards choice-cards">
        <article class="recipe-card">
          <h3>Edible/Topical Recipe Card</h3>
          <p>Use the existing additive calculator for potency %, mg/unit, gummies, topicals, and other production formulas.</p>
          <button class="primary" data-new-card-type="Edible/Topical">Create Edible/Topical</button>
        </article>
        <article class="recipe-card">
          <h3>Vape Recipe Card</h3>
          <p>Use a distillate-first formula where concentrate is treated as a normal ingredient and additive percentages are recorded only.</p>
          <button class="primary" data-new-card-type="Vape">Create Vape Card</button>
        </article>
        <article class="recipe-card">
          <h3>Resin Blend Calculator</h3>
          <p>Add multiple distillates and resins, enter the mix vessels used, and calculate an identical recipe for each jar. Record potency, terpene percentages, and Metrc numbers.</p>
          <button data-new-card-type="Resin Blend Calculator" class="primary">New Resin Blend Calculator</button>
        </article>
      </div>
    </section>
  `;
  content.querySelectorAll("[data-new-card-type]").forEach((button) => bindAction(button, () => {
    return renderEditor(null, blankRecipe(button.dataset.newCardType));
  }));
}

async function renderEditor(id, recipe = null, mode = null) {
  const viewRequest = beginView();
  state.view = "editor";
  const nextRecipe = recipe || (id ? await api(`/api/recipes/${id}`) : blankRecipe());
  if (viewRequest !== viewRequestSequence) return;
  state.currentRecipe = nextRecipe;
  state.editorMode = mode || (state.currentRecipe.status === "Published"
    ? "published-view"
    : state.currentRecipe.status === "Template" ? "template-view" : "draft");
  if (isResinBlendRecipe(state.currentRecipe)) return renderResinBlendEditor();
  syncVapeDistillateIngredient(state.currentRecipe);
  syncDistillateResinBlendIngredients(state.currentRecipe);
  state.currentRecipe.calculations = state.currentRecipe.calculations || calculateClientRecipe(state.currentRecipe);
  const r = state.currentRecipe;
  const publishedView = state.editorMode === "published-view";
  const publishedEdit = state.editorMode === "published-edit";
  const templateView = state.editorMode === "template-view";
  const templateEdit = state.editorMode === "template-edit";
  const templateRecipe = r.status === "Template";
  const templateLocked = templateView;
  const readOnlyRecipe = publishedView || templateLocked;
  const editingPublishedRecord = publishedEdit || templateEdit;
  const savingAsNewDocument = !r.id && Boolean(r.copied_from_recipe_id);
  const formulaLocked = readOnlyRecipe || Boolean(r.copy_lock_formula);
  const vapeRecipe = isVapeRecipe(r);
  const blendRecipe = isDistillateResinBlendRecipe(r);
  const identityLocked = readOnlyRecipe;
  const headerLocked = readOnlyRecipe;
  setPage(r.name, readOnlyRecipe ? `${templateRecipe ? "Template" : "Published recipe"} is read-only. Select Edit to make changes.` : "Make all needed recipe changes, then apply them to update the calculated quantities.");
  content.innerHTML = `
    ${blendRecipe ? '<section class="section no-print"><h2>Mixing distillates and resins across jars?</h2><p>Use the Resin Blend Calculator to enter each distillate and resin separately and divide them evenly among mix vessels. This older card calculates resin additions to an existing blend.</p><button id="startPerJarBlend" class="primary">Start Per-Jar Resin Blend Calculator</button><p class="helper">Copies recipe details into a new draft. Enter the individual distillate and resin amounts there.</p></section>' : ""}
    <section class="section">
      <div class="section-header">
        <div>${statusBadge(r)}</div>
        <div class="toolbar">
          <button id="closeWithoutSaving">Close Without Saving</button>
          ${publishedView ? '<button id="editPublished" class="primary">Edit</button><button id="unpublishRecipe">Unpublish</button><button id="deleteRecipe" class="danger">Delete</button>' : templateLocked ? '<button id="editTemplate" class="primary">Edit</button><button id="exportTemplateRecipe">Export Template</button><button id="deleteRecipe" class="danger">Delete</button>' : `<button id="saveRecipe" class="primary">${editingPublishedRecord ? "Save Changes" : savingAsNewDocument ? "Save as New Document" : "Save Draft"}</button>${templateRecipe && r.id ? '<button id="exportTemplateRecipe">Export Template</button>' : ""}${r.id ? '<button id="deleteRecipe" class="danger">Delete</button>' : ""}`}
          ${r.id ? '<button id="duplicateRecipe">Duplicate Recipe</button><button id="duplicateNewRecipe">Duplicate and Start New Recipe</button>' : ""}
          ${r.id && !publishedView && !templateRecipe ? '<button id="makeTemplate">Make Template</button><button id="publishRecipe">Publish New Version</button><button id="archiveRecipe" class="danger">Archive Recipe</button>' : ""}
          ${r.id && templateLocked ? '<button id="archiveRecipe" class="danger">Archive Template</button>' : ""}
        </div>
      </div>
      <div class="grid">
        ${field("recipe_card_type", "Recipe card type", vapeRecipe ? "Vape" : blendRecipe ? "Distillate/Resin Blend" : "Edible/Topical", "Fresh recipes choose this before editing. Duplicates keep the original card type.", "text", true)}
        ${field("name", "Recipe name", r.name, "", "text", identityLocked)}
        ${field("product_type", "Product type", r.product_type, "", "text", identityLocked)}
        ${field("flavor", "Flavor", r.flavor, "", "text", identityLocked)}
        ${field("current_version", "Version to publish", r.current_version || suggestNextVersion(r.current_version), "Editable recommendation used when this recipe is published.", "text", identityLocked)}
        ${field("expected_production_date", "Expected production date", r.expected_production_date, "Required before publishing. Published cards appear on this calendar date.", "date", headerLocked)}
        ${vapeRecipe || blendRecipe ? ""
          : selectField("batch_size_mode", "Batch size means", r.batch_size_mode || "grams", [["grams", "Total batch size in grams"], ["units", "Units to make"]], "Choose whether batch size is a total gram batch or a number of finished units.", headerLocked)}
        ${field("batch_size", vapeRecipe ? "L of Distillate" : blendRecipe ? "Starting blend quantity (grams)" : r.batch_size_mode === "units" ? "Units to make" : "Total batch size", r.batch_size, vapeRecipe ? "This autofills the first ingredient as Concentrate - THC Distillate." : blendRecipe ? "Quantity of the existing distillate/resin blend." : r.batch_size_mode === "units" ? "The app multiplies this by weight per unit to calculate total grams." : "Total recipe batch size in grams.", "number", readOnlyRecipe)}
        ${blendRecipe ? field("potency_percent", "Starting distillate %", r.potency_percent, "The attached calculator starts at 70%.", "number", readOnlyRecipe) : ""}
        ${blendRecipe ? field("target_mg_per_unit", "Goal distillate %", r.target_mg_per_unit, "The attached calculator targets 50%.", "number", readOnlyRecipe) : ""}
        ${blendRecipe ? "" : field("unit_weight", vapeRecipe ? "% of terps in recipe" : "Weight per unit", r.unit_weight, vapeRecipe ? "Record the planned terpene percentage for this vape formula." : r.batch_size_mode === "units" ? "Required to convert units to total batch grams." : "Reference value only for estimating yield from total grams.", "number", readOnlyRecipe)}
        ${vapeRecipe ? selectField("vape_unit_size", "Unit size", r.vape_unit_size || 1, [[1, "1g units"], [2, "2g units"]], "Used to calculate theoretical and real yield units from the final batch grams.", readOnlyRecipe) : ""}
        ${vapeRecipe || blendRecipe ? "" : field("unit_weight_unit", "Weight unit", r.unit_weight_unit, "", "text", headerLocked)}
      </div>
      ${formulaLocked ? '<div class="warning">This recipe formula is locked. Select Unlock Formula in the Ingredients section to change quantities, add ingredients, or remove ingredients. Batch quantities are calculated automatically.</div>' : ""}
    </section>
    ${renderMetrics(r)}
    ${renderActiveAdditiveTool(r, readOnlyRecipe)}
    <section class="section">
      <div class="section-header">
        <h2>Ingredients</h2>
        <div class="toolbar">
          <button id="toggleFormulaLock">${formulaLocked ? "Unlock Formula" : "Lock Formula"}</button>
          ${formulaLocked ? "" : '<button id="addIngredient">Add Ingredient</button>'}
        </div>
      </div>
      <div class="table-wrap ingredient-table-wrap">
        <table class="ingredient-table">
          <thead>
            <tr>
              <th>Type</th><th>Name</th><th>Formula qty</th><th>Formula %</th><th>Unit</th><th>Vendor</th><th>Notes</th><th class="batch-heading">Batch qty to use</th><th></th>
            </tr>
          </thead>
          <tbody id="ingredientRows"></tbody>
        </table>
      </div>
    </section>
    ${ingredientOptionsMarkup()}
    <section class="section">
      <div class="section-header">
        <h2>SOP Instructions</h2>
        ${readOnlyRecipe ? "" : '<button id="addStep">Add Step</button>'}
      </div>
      <div id="stepRows"></div>
    </section>
    <section class="section">
      <h2>Internal Draft Notes</h2>
      <textarea id="notesField" ${readOnlyRecipe ? "readonly" : ""}>${(r.notes || []).join("\n")}</textarea>
    </section>
    <section class="section no-print">
      ${readOnlyRecipe ? "" : '<p id="calculationStatus" class="helper">Calculated quantities reflect the last applied values. Make multiple edits, then use the button below.</p>'}
      <div class="toolbar">
        ${readOnlyRecipe ? "" : '<button id="recalculate" class="primary">Apply Changes &amp; Recalculate</button>'}
        ${r.current_version && !templateLocked ? '<button id="previewCard">Preview Final Card</button>' : ""}
      </div>
    </section>
  `;
  renderIngredientRows();
  renderStepRows();
  bindEditor();
  if (!ingredientsLoaded) {
    const notice = document.createElement("p");
    notice.className = "helper";
    notice.setAttribute("role", "status");
    content.prepend(notice);
    const loadChoices = async () => {
      notice.textContent = "Loading ingredient choices. You can fill in the recipe while they load.";
      try {
        await loadIngredientsMaster();
        if (viewRequest !== viewRequestSequence) return;
        content.querySelectorAll('[data-field="ingredient_name"], [data-additive-field="ingredient_name"]').forEach(select => {
          const value = select.value;
          select.innerHTML = ingredientNameOptions(value);
          select.value = value;
        });
        notice.remove();
      } catch (error) {
        if (viewRequest !== viewRequestSequence) return;
        notice.textContent = "Ingredient choices could not load. ";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "Retry ingredient choices";
        notice.append(retry);
        bindAction(retry, loadChoices);
      }
    };
    void loadChoices();
  }
}

function field(name, label, value, help = "", type = "text", locked = false) {
  return `<label>${label}${help ? `<span class="helper">${help}</span>` : ""}<input name="${name}" type="${type}" step="any" value="${escapeHtml(value ?? "")}" ${locked ? "readonly" : ""}></label>`;
}

function selectField(name, label, value, options, help = "", locked = false) {
  return `<label>${label}${help ? `<span class="helper">${help}</span>` : ""}<select name="${name}" ${locked ? "disabled" : ""}>${options.map(([optionValue, text]) => `<option value="${optionValue}" ${String(optionValue) === String(value) ? "selected" : ""}>${text}</option>`).join("")}</select></label>`;
}

function renderMetrics(recipe) {
  const c = recipe.calculations || {};
  const y = yieldDisplay(c);
  if (isDistillateResinBlendRecipe(recipe)) {
    return `
      <section class="section" id="calcSummary">
        <div class="grid">
          <div class="metric"><strong>Starting blend</strong><p>${qty(c.blend_starting_grams)} grams</p></div>
          <div class="metric"><strong>Starting composition</strong><p>${pct(c.blend_starting_distillate_percent)} distillate / ${pct(c.blend_starting_resin_percent)} live resin</p></div>
          <div class="metric"><strong>Live resin needed</strong><p>${qty(c.blend_resin_needed_grams)} grams</p></div>
          <div class="metric"><strong>Final blend</strong><p>${qty(c.final_batch_grams)} grams at ${pct(c.blend_goal_distillate_percent)} distillate</p></div>
        </div>
        ${numeric(c.blend_goal_distillate_percent) >= numeric(c.blend_starting_distillate_percent)
          ? '<div class="warning">Goal distillate % must be lower than the starting distillate % to calculate a live resin addition.</div>'
          : ""}
      </section>
    `;
  }
  return `
    <section class="section" id="calcSummary">
      <div class="grid">
        <div class="metric"><strong>Formula total</strong><p>${qty(c.formula_total)} base units</p></div>
        <div class="metric"><strong>Percent total</strong><p>${pct(c.percent_total)}</p></div>
        <div class="metric"><strong>${isVapeRecipe(recipe) ? "Distillate" : "Total batch size"}</strong><p>${qty(isVapeRecipe(recipe) ? c.distillate_grams : c.total_batch_grams)} grams</p></div>
        <div class="metric"><strong>${isVapeRecipe(recipe) ? "Final batch" : "Batch total"}</strong><p>${qty(isVapeRecipe(recipe) ? c.final_batch_grams : c.batch_total)} grams</p></div>
        <div class="metric"><strong>Real yield</strong><p>${y.real}</p></div>
        <div class="metric"><strong>Theoretical yield</strong><p>${y.theoretical}</p></div>
      </div>
      <div class="helper">${y.note}</div>
      ${isVapeRecipe(recipe)
        ? `<div class="helper">Vape terpene math: ${qty(c.distillate_grams)} grams distillate needs ${qty(c.terpene_total_grams)} grams terpenes for ${pct(c.terpene_percent)} of a ${qty(c.final_batch_grams)} gram final batch.</div>`
        : `<div class="helper">Active/additive math totals: ${qty(c.active_mass_per_unit_mg)} mg physical additive per unit across ${(c.active_additives || []).length} additive calculation(s), ${qty(c.active_ingredient_grams)} grams total additive. Yield shown as ${y.real} real yield based on 5% loss; ${y.theoretical} theoretical yield assumes no waste.</div>`}
      ${(c.warnings || []).map((warning) => `<div class="warning">${warning}</div>`).join("")}
    </section>
  `;
}

function findActiveIngredientIndex(recipe) {
  const index = activeIngredientIndex(recipe.ingredients || []);
  return index === "" ? 0 : index;
}

function syncVapeDistillateIngredient(recipe = state.currentRecipe) {
  if (!isVapeRecipe(recipe)) return;
  recipe.batch_size_mode = "liters";
  recipe.batch_unit = "L";
  recipe.unit_weight_unit = "%";
  recipe.ingredients = recipe.ingredients || [];
  if (!recipe.ingredients.length) recipe.ingredients.push(vapeDistillateIngredient(recipe.batch_size));
  const first = recipe.ingredients[0];
  first.ingredient_name = "Concentrate - THC Distillate";
  first.ingredient_type = first.ingredient_type || "SB";
  first.unit = "grams";
  first.formula_qty = vapeDistillateGrams(recipe);
  first.formula_percent = numeric(recipe.batch_size) > 0 ? 1 : 0;
  first.batch_qty = vapeDistillateGrams(recipe);
  first.notes = first.notes || "Vape distillate base";
}

function syncDistillateResinBlendIngredients(recipe = state.currentRecipe) {
  if (!isDistillateResinBlendRecipe(recipe)) return;
  recipe.batch_size_mode = "grams";
  recipe.batch_unit = "grams";
  recipe.unit_weight_unit = "grams";
  recipe.ingredients = recipe.ingredients || [];
  while (recipe.ingredients.length < 2) recipe.ingredients.push({});
  Object.assign(recipe.ingredients[0], {
    ingredient_type: recipe.ingredients[0].ingredient_type || "SB",
    ingredient_name: recipe.ingredients[0].ingredient_name || "Starting Distillate/Resin Blend",
    unit: "grams",
    notes: recipe.ingredients[0].notes || "Starting blend"
  });
  Object.assign(recipe.ingredients[1], {
    ingredient_type: recipe.ingredients[1].ingredient_type || "SB",
    ingredient_name: recipe.ingredients[1].ingredient_name || "Live Resin",
    unit: "grams",
    notes: recipe.ingredients[1].notes || "Calculated live resin addition"
  });
}

function newAdditiveCalculation(name = "", ingredientIndex = "") {
  return {
    id: `additive-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    ingredient_name: name,
    ingredient_index: ingredientIndex,
    concentration_type: "percent",
    metrc_number: "",
    target_mg_per_unit: "",
    potency_percent: "",
    recorded_percent: "",
    mg_per_unit: "",
    mg_per_g: "",
    grams_per_unit: "",
    unit_count: ""
  };
}

function ensureActiveAdditives(recipe) {
  if (!recipe.active_additives) {
    if (isVapeRecipe(recipe)) {
      recipe.active_additives = [];
      return recipe.active_additives;
    }
    const ingredients = recipe.ingredients || [];
    const index = findActiveIngredientIndex(recipe);
    recipe.active_additives = ingredients.length
      ? [newAdditiveCalculation(ingredients[index]?.ingredient_name || "", String(index))]
      : [];
  }
  return recipe.active_additives;
}

function existingIngredientOptions(value = "") {
  const ingredients = state.currentRecipe?.ingredients || [];
  return `
    <option value="" ${value === "" ? "selected" : ""}>Select ingredient</option>
    ${ingredients.map((item, index) => `<option value="${index}" ${String(index) === String(value) ? "selected" : ""}>${escapeHtml(item.ingredient_name || `Ingredient ${index + 1}`)}</option>`).join("")}
  `;
}

function additiveRowAmount(row, calculations) {
  const calculated = (calculations?.active_additives || []).find((item) => item.id === row.id);
  return numeric(calculated?.calculated_grams ?? row.calculated_grams);
}

function additiveCalculatedRow(row, calculations) {
  return (calculations?.active_additives || []).find((item) => item.id === row.id) || row;
}

function concentrationTypeOptions(value = "percent") {
  const selected = value === "mg_per_unit" ? "mg_per_unit" : "percent";
  return `
    <option value="percent" ${selected === "percent" ? "selected" : ""}>%</option>
    <option value="mg_per_unit" ${selected === "mg_per_unit" ? "selected" : ""}>Mg/unit</option>
  `;
}

function additiveNumberInput(field, value, locked, disabled = false) {
  return `<input type="number" step="any" min="0" data-additive-field="${field}" value="${escapeHtml(value ?? "")}" ${locked ? "readonly" : ""} ${disabled ? "disabled" : ""}>`;
}

function additiveTextInput(field, value, locked, placeholder = "") {
  return `<input data-additive-field="${field}" value="${escapeHtml(value ?? "")}" placeholder="${escapeHtml(placeholder)}" ${locked ? "readonly" : ""}>`;
}

function additiveUnitCountValue(row, calculated) {
  const explicit = row.unit_count === undefined || row.unit_count === null ? "" : row.unit_count;
  return numeric(explicit) > 0 ? explicit : calculated.calculated_unit_count || "";
}

function renderActiveAdditiveTool(recipe, locked = false) {
  const c = recipe.calculations || {};
  const y = yieldDisplay(c);
  if (isDistillateResinBlendRecipe(recipe)) {
    return `
      <section class="section" id="activeAdditiveTool">
        <div class="section-header">
          <div>
            <h2>Distillate / Resin Blend Calculator</h2>
            <p class="helper">Live resin needed = (starting blend × starting distillate % ÷ goal distillate %) − starting blend.</p>
          </div>
        </div>
        <div class="grid">
          <div class="metric"><strong>Starting blend</strong><p>${qty(c.blend_starting_grams)} grams</p></div>
          <div class="metric"><strong>Starting live resin</strong><p>${pct(c.blend_starting_resin_percent)}</p></div>
          <div class="metric"><strong>Live resin to add</strong><p>${qty(c.blend_resin_needed_grams)} grams</p></div>
          <div class="metric"><strong>Quantity after blending</strong><p>${qty(c.final_batch_grams)} grams</p></div>
        </div>
      </section>
    `;
  }
  const additives = ensureActiveAdditives(recipe);
  if (isVapeRecipe(recipe)) {
    return `
      <section class="section" id="activeAdditiveTool">
        <div class="section-header">
          <div>
            <h2>Terpene Calculator</h2>
            <p class="helper">The app calculates total terpene grams from the distillate amount and target terpene percent, then splits that mass by each terpene row.</p>
          </div>
        </div>
        <div class="grid">
          <div class="metric"><strong>Distillate</strong><p>${qty(c.distillate_grams)} grams</p></div>
          <div class="metric"><strong>Target terpenes</strong><p>${pct(c.terpene_percent)}</p></div>
          <div class="metric"><strong>Total terpenes to add</strong><p>${qty(c.terpene_total_grams)} grams</p></div>
          <div class="metric"><strong>Final batch</strong><p>${qty(c.final_batch_grams)} grams</p></div>
        </div>
        <div class="table-wrap active-additive-wrap">
          <table class="active-additive-table">
            <thead>
              <tr>
                <th>Terpene</th>
                <th>% of terpene blend</th>
                <th>Metrc #</th>
                <th>Calculated grams</th>
                <th>Match to recipe ingredient</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${additives.length ? additives.map((row, index) => `
                <tr data-additive-index="${index}">
                  <td data-mobile-label="Terpene"><select data-additive-field="ingredient_name" ${locked ? "disabled" : ""}>${ingredientNameOptions(row.ingredient_name || "")}</select></td>
                  <td data-mobile-label="% of terpene blend"><input type="number" step="any" min="0" data-additive-field="terpene_share_percent" value="${escapeHtml(row.terpene_share_percent !== undefined && row.terpene_share_percent !== "" ? row.terpene_share_percent * 100 : row.recorded_percent ?? row.potency_percent ?? "")}" ${locked ? "readonly" : ""}></td>
                  <td data-mobile-label="Metrc #">${additiveTextInput("metrc_number", row.metrc_number || row.metrc || "", locked, "Optional")}</td>
                  <td data-mobile-label="Calculated grams"><input class="calculated" readonly value="${qty(row.calculated_grams)}"></td>
                  <td data-mobile-label="Match to ingredient"><select data-additive-field="ingredient_index" ${locked || !state.currentRecipe.ingredients.length ? "disabled" : ""}>${existingIngredientOptions(row.ingredient_index ?? "")}</select></td>
                  <td data-mobile-label="Actions"><button class="danger" data-remove-additive="${index}" ${locked ? "disabled" : ""}>Delete</button></td>
                </tr>
              `).join("") : '<tr><td colspan="6" class="helper">No terpene rows yet.</td></tr>'}
            </tbody>
          </table>
        </div>
        <div class="toolbar active-tool-actions">
          <button id="addActiveToRecipe" ${locked ? "disabled" : ""}>Add New Terpene To Recipe</button>
          <button id="addAdditiveCalculation" ${locked ? "disabled" : ""}>New Terpene Calculation</button>
        </div>
      </section>
    `;
  }
  return `
    <section class="section" id="activeAdditiveTool">
      <div class="section-header">
        <div>
          <h2>Active / Additive Calculator</h2>
          <p class="helper">Choose % for potency-based concentrates or Mg/unit for concentrates labeled in mg per gram. The calculated grams can be applied to the matched recipe ingredient.</p>
        </div>
      </div>
      <div class="grid">
        <div class="metric"><strong>Total physical additive per unit</strong><p>${qty(c.active_mass_per_unit_mg)} mg</p></div>
        <div class="metric"><strong>Total physical additive per unit</strong><p>${qty(c.active_mass_per_unit_grams)} grams</p></div>
        <div class="metric"><strong>Real yield</strong><p>${y.real}</p></div>
        <div class="metric"><strong>Total additive grams</strong><p>${qty(c.active_ingredient_grams)} grams</p></div>
      </div>
      <div class="table-wrap active-additive-wrap">
        <table class="active-additive-table">
          <thead>
            <tr>
              <th>Additive</th>
              <th>Basis</th>
              <th>Metrc #</th>
              <th>Target mg/unit</th>
              <th>Potency %</th>
              <th>mg/g concentrate</th>
              <th>g/unit</th>
              <th>Units</th>
              <th>Total mg</th>
              <th>Physical mg/unit</th>
              <th>Calculated grams</th>
              <th>Match to recipe ingredient</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${additives.length ? additives.map((row, index) => `
              <tr data-additive-index="${index}">
                ${(() => {
                  const calculated = additiveCalculatedRow(row, c);
                  const type = calculated.concentration_type === "mg_per_unit" ? "mg_per_unit" : "percent";
                  return `
                    <td data-mobile-label="Additive"><select data-additive-field="ingredient_name" ${locked ? "disabled" : ""}>${ingredientNameOptions(row.ingredient_name || "")}</select></td>
                    <td data-mobile-label="Basis"><select data-additive-field="concentration_type" ${locked ? "disabled" : ""}>${concentrationTypeOptions(type)}</select></td>
                    <td data-mobile-label="Metrc #">${additiveTextInput("metrc_number", row.metrc_number || row.metrc || "", locked, "Optional")}</td>
                    <td data-mobile-label="${type === "percent" ? "Target mg/unit" : "Mg/unit"}">${type === "percent" ? additiveNumberInput("target_mg_per_unit", row.target_mg_per_unit, locked) : additiveNumberInput("mg_per_unit", row.mg_per_unit ?? row.target_mg_per_unit, locked)}</td>
                    <td data-mobile-label="Potency %">${type === "percent" ? additiveNumberInput("potency_percent", row.potency_percent, locked) : '<input class="calculated" readonly value="">'} </td>
                    <td data-mobile-label="mg/g concentrate">${type === "mg_per_unit" ? additiveNumberInput("mg_per_g", row.mg_per_g, locked) : '<input class="calculated" readonly value="">'} </td>
                    <td data-mobile-label="g/unit">${type === "mg_per_unit" ? additiveNumberInput("grams_per_unit", row.grams_per_unit, locked) : '<input class="calculated" readonly value="">'} </td>
                    <td data-mobile-label="Units">${type === "mg_per_unit" ? additiveNumberInput("unit_count", additiveUnitCountValue(row, calculated), locked) : '<input class="calculated" readonly value="">'} </td>
                    <td data-mobile-label="Total mg"><input class="calculated" readonly value="${qty(calculated.total_active_mg)}"></td>
                    <td data-mobile-label="Physical mg/unit"><input class="calculated" readonly value="${qty(calculated.physical_mg_per_unit)}"></td>
                    <td data-mobile-label="Calculated grams"><input class="calculated" readonly value="${qty(calculated.calculated_grams)}"></td>
                  `;
                })()}
                <td data-mobile-label="Match to ingredient"><select data-additive-field="ingredient_index" ${locked || !state.currentRecipe.ingredients.length ? "disabled" : ""}>${existingIngredientOptions(row.ingredient_index ?? "")}</select></td>
                <td data-mobile-label="Actions"><button class="danger" data-remove-additive="${index}" ${locked ? "disabled" : ""}>Delete</button></td>
              </tr>
            `).join("") : '<tr><td colspan="13" class="helper">No additive calculations yet.</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="toolbar active-tool-actions">
        <button id="applyActiveQty" class="primary" ${locked || !additives.length ? "disabled" : ""}>Apply Calculated Qty To Matches</button>
        <button id="addActiveToRecipe" ${locked ? "disabled" : ""}>Add New Additive To Recipe</button>
        <button id="addAdditiveCalculation" ${locked ? "disabled" : ""}>New Additive Calculation</button>
      </div>
      ${locked ? '<div class="helper">Formula ingredient quantities are locked for this recipe mode. Use Duplicate and Start New Recipe to create an editable formula.</div>' : ""}
    </section>
  `;
}

function refreshCalculationDisplay(updateRows = false, recalculate = true) {
  if (isResinBlendRecipe()) return updateResinBlendResult();
  if (!state.currentRecipe) return;
  if (recalculate) {
    syncVapeDistillateIngredient(state.currentRecipe);
    syncDistillateResinBlendIngredients(state.currentRecipe);
    state.currentRecipe.calculations = calculateClientRecipe(state.currentRecipe);
    state.currentRecipe.active_additives = state.currentRecipe.calculations.active_additives || state.currentRecipe.active_additives || [];
    if (!isVapeRecipe() && !isDistillateResinBlendRecipe() && state.currentRecipe.active_additives?.length && applyAdditiveCalculationsToMatches()) {
      state.currentRecipe.calculations = calculateClientRecipe(state.currentRecipe);
      state.currentRecipe.active_additives = state.currentRecipe.calculations.active_additives || state.currentRecipe.active_additives || [];
    }
    state.currentRecipe.ingredients = state.currentRecipe.calculations.ingredients;
  }
  const summary = content.querySelector("#calcSummary");
  if (summary) summary.outerHTML = renderMetrics(state.currentRecipe);
  const activeTool = content.querySelector("#activeAdditiveTool");
  if (activeTool) {
    const locked = state.editorMode === "published-view" || state.editorMode === "template-view";
    activeTool.outerHTML = renderActiveAdditiveTool(state.currentRecipe, locked);
    bindActiveAdditiveTool();
  }

  const status = content.querySelector("#calculationStatus");
  if (status) {
    status.textContent = "Calculated quantities are up to date. Save to keep your changes.";
    status.classList.remove("calculation-pending");
  }
  if (!updateRows) return;
  content.querySelectorAll("#ingredientRows tr").forEach((row) => {
    const index = Number(row.dataset.index);
    const item = state.currentRecipe.ingredients[index];
    if (!item) return;
    const qtyInput = row.querySelector('[data-field="formula_qty"]');
    const percent = row.querySelector('[data-field="formula_percent"]');
    const batch = row.querySelector('[data-field="batch_qty"]');
    if (qtyInput && document.activeElement !== qtyInput) qtyInput.value = item.formula_qty;
    if (percent && document.activeElement !== percent) percent.value = item.formula_percent;
    if (batch) batch.value = item.batch_qty;
  });
}

function markCalculationsPending() {
  const status = content.querySelector("#calculationStatus");
  if (!status) return;
  status.textContent = "Changes are waiting to be applied. Calculated quantities below still reflect the previous values.";
  status.classList.add("calculation-pending");
}

function rerenderActiveAdditiveTool() {
  const activeTool = content.querySelector("#activeAdditiveTool");
  if (!activeTool) return;
  const locked = state.editorMode === "published-view" || state.editorMode === "template-view";
  activeTool.outerHTML = renderActiveAdditiveTool(state.currentRecipe, locked);
  bindActiveAdditiveTool();
}

function applyAdditiveCalculationsToMatches() {
  if (isVapeRecipe()) return 0;
  const ingredients = state.currentRecipe.ingredients || [];
  const totalBatchGrams = numeric(state.currentRecipe.calculations?.total_batch_grams || state.currentRecipe.batch_size);
  if (!ingredients.length || totalBatchGrams <= 0) return 0;
  return allocateFormula(ingredients, (state.currentRecipe.active_additives || []).map(row => ({
    ...row, calculated_grams: additiveRowAmount(row, state.currentRecipe.calculations)
  })), totalBatchGrams);
}

function bindActiveAdditiveTool() {
  ensureActiveAdditives(state.currentRecipe);
  content.querySelectorAll("[data-additive-field]").forEach((input) => {
    const updateAdditive = () => {
      const row = input.closest("[data-additive-index]");
      const additive = state.currentRecipe.active_additives[Number(row.dataset.additiveIndex)];
      if (!additive) return;
      additive[input.dataset.additiveField] = input.dataset.additiveField === "terpene_share_percent"
        ? Number(input.value) / 100
        : input.type === "number" ? Number(input.value) : input.value;
      if (input.dataset.additiveField === "ingredient_index") {
        const ingredient = state.currentRecipe.ingredients[Number(additive.ingredient_index)];
        if (ingredient) additive.ingredient_name = ingredient.ingredient_name || additive.ingredient_name || "";
      }
      if (input.dataset.additiveField === "ingredient_name") {
        const ingredient = state.currentRecipe.ingredients[Number(additive.ingredient_index)];
        if (ingredient) {
          ingredient.ingredient_name = additive.ingredient_name;
          applyMasterIngredientDefaults(ingredient, masterIngredientByName(additive.ingredient_name));
          renderIngredientRows();
        }
      }
      if (input.dataset.additiveField === "concentration_type" && additive.concentration_type === "mg_per_unit" && !additive.mg_per_unit) {
        additive.mg_per_unit = additive.target_mg_per_unit || "";
      }
      markCalculationsPending();
      if (input.dataset.additiveField === "concentration_type") rerenderActiveAdditiveTool();
    };
    input.addEventListener(input.tagName === "SELECT" ? "change" : "input", updateAdditive);
  });
  bindAction(content.querySelector("#applyActiveQty"), () => {
    refreshCalculationDisplay(true);
    showToast("Calculated quantities updated.");
  });
  bindAction(content.querySelector("#addActiveToRecipe"), () => {
    const name = "";
    const ingredient = {
      ingredient_name: name,
      ingredient_type: "",
      unit: isVapeRecipe() ? "L" : "grams",
      formula_qty: 0,
      formula_percent: 0,
      batch_qty: 0,
      notes: isVapeRecipe() ? "Vape additive record" : "Active/additive calculated from target dose and potency."
    };
    const newIndex = state.currentRecipe.ingredients.push(ingredient) - 1;
    state.currentRecipe.active_additives.push(newAdditiveCalculation(name, String(newIndex)));
    renderIngredientRows();
    rerenderActiveAdditiveTool();
    markCalculationsPending();
    showToast("New additive added to recipe and calculator.");
  });
  bindAction(content.querySelector("#addAdditiveCalculation"), () => {
    state.currentRecipe.active_additives.push(newAdditiveCalculation("", ""));
    rerenderActiveAdditiveTool();
    markCalculationsPending();
    showToast("New additive calculation added.");
  });
  content.querySelectorAll("[data-remove-additive]").forEach((button) => bindAction(button, () => {
    state.currentRecipe.active_additives.splice(Number(button.dataset.removeAdditive), 1);
    rerenderActiveAdditiveTool();
    markCalculationsPending();
    showToast("Additive calculation removed.");
  }));
}

function renderIngredientRows() {
  const tbody = content.querySelector("#ingredientRows");
  tbody.innerHTML = "";
  const readOnlyRecipe = state.editorMode === "published-view" || state.editorMode === "template-view";
  const formulaLocked = readOnlyRecipe || Boolean(state.currentRecipe.copy_lock_formula);
  (state.currentRecipe.ingredients || []).forEach((item, index) => {
    const row = document.querySelector("#recipeRowTemplate").content.firstElementChild.cloneNode(true);
    row.dataset.index = index;
    if (item.match_status === "review") row.classList.add("match-review");
    row.querySelectorAll("input, select").forEach((input) => {
      if (input.dataset.field === "ingredient_name") {
        input.innerHTML = ingredientNameOptions(item.ingredient_name);
      }
      input.value = item[input.dataset.field] ?? "";
      if (input.dataset.field === "ingredient_name") {
        input.title = item.original_ingredient_name && item.original_ingredient_name !== item.ingredient_name
          ? `Imported as "${item.original_ingredient_name}". Review this best guess.`
          : "";
        if (item.match_status === "review") {
          input.insertAdjacentHTML("afterend", `<div class="match-alert">Review match. Imported as "${escapeHtml(item.original_ingredient_name || "")}".</div>`);
        }
      }
      if (readOnlyRecipe || ["batch_qty"].includes(input.dataset.field) || (formulaLocked && ["formula_qty", "formula_percent"].includes(input.dataset.field))) {
        if (input.tagName === "SELECT") input.disabled = true;
        else input.readOnly = true;
      }
      const updateIngredientField = () => {
        state.currentRecipe.ingredients[index][input.dataset.field] = input.type === "number" ? Number(input.value) : input.value;
        if (input.dataset.field === "formula_qty") {
          state.currentRecipe._formulaQtyEdited = true;
        } else if (input.dataset.field === "formula_percent") {
          state.currentRecipe.ingredients[index]._formulaPercentEdited = true;
        }
        if (input.dataset.field === "ingredient_name") {
          const master = masterIngredientByName(input.value);
          if (master) {
            applyMasterIngredientDefaults(state.currentRecipe.ingredients[index], master);
            const typeSelect = row.querySelector('[data-field="ingredient_type"]');
            const unitInput = row.querySelector('[data-field="unit"]');
            if (typeSelect) typeSelect.value = state.currentRecipe.ingredients[index].ingredient_type || "";
            if (unitInput) unitInput.value = state.currentRecipe.ingredients[index].unit || "";
          }
          state.currentRecipe.ingredients[index].match_status = "matched";
          state.currentRecipe.ingredients[index].match_confidence = 1;
        }
        markCalculationsPending();
      };
      input.addEventListener(input.tagName === "SELECT" ? "change" : "input", updateIngredientField);
    });
    const removeButton = row.querySelector("[data-action='removeIngredient']");
    if (readOnlyRecipe || formulaLocked) {
      removeButton.remove();
    } else {
      removeButton.addEventListener("click", () => {
        state.currentRecipe.ingredients.splice(index, 1);
        state.currentRecipe.active_additives = (state.currentRecipe.active_additives || [])
          .filter((additive) => additive.ingredient_index === "" || additive.ingredient_index == null || Number(additive.ingredient_index) !== index)
          .map((additive) => ({
            ...additive,
            ingredient_index: Number(additive.ingredient_index) > index
              ? String(Number(additive.ingredient_index) - 1)
              : additive.ingredient_index
          }));
        state.currentRecipe._formulaQtyEdited = true;
        renderIngredientRows();
        rerenderActiveAdditiveTool();
        markCalculationsPending();
      });
    }
    tbody.appendChild(row);
  });
}

function mirrorFormulaField(index, changedField) {
  if (!["formula_qty", "formula_percent"].includes(changedField)) return;
  const ingredient = state.currentRecipe.ingredients[index];
  if (!ingredient) return;
  const otherQtyTotal = state.currentRecipe.ingredients.reduce((sum, item, itemIndex) => (
    itemIndex === index ? sum : sum + numeric(item.formula_qty)
  ), 0);
  const currentTotal = otherQtyTotal + numeric(ingredient.formula_qty);

  if (changedField === "formula_qty") {
    ingredient.formula_percent = currentTotal > 0 ? numeric(ingredient.formula_qty) / currentTotal : 0;
    return;
  }

  const percent = normalizePercentInput(ingredient.formula_percent);
  ingredient.formula_percent = percent;
  if (percent >= 1) {
    ingredient.formula_qty = otherQtyTotal > 0 ? otherQtyTotal : numeric(state.currentRecipe.batch_size);
  } else if (otherQtyTotal > 0) {
    ingredient.formula_qty = (percent * otherQtyTotal) / (1 - percent);
  } else {
    ingredient.formula_qty = percent * numeric(state.currentRecipe.batch_size);
  }
}

function renderStepRows() {
  const wrapper = content.querySelector("#stepRows");
  const locked = state.editorMode === "published-view" || state.editorMode === "template-view";
  wrapper.innerHTML = (state.currentRecipe.steps || []).map((step, index) => `
    <div class="toolbar step-row" data-index="${index}">
      <textarea ${locked ? "readonly" : ""}>${step.instruction_text || ""}</textarea>
      ${locked ? "" : `<button data-up="${index}">↑</button><button data-down="${index}">↓</button><button data-remove-step="${index}" class="danger">Remove</button>`}
    </div>
  `).join("");
  wrapper.querySelectorAll("textarea").forEach((textarea) => textarea.addEventListener("input", () => {
    if (locked) return;
    const index = Number(textarea.closest(".step-row").dataset.index);
    state.currentRecipe.steps[index].instruction_text = textarea.value;
  }));
  wrapper.querySelectorAll("[data-remove-step]").forEach((button) => bindAction(button, () => {
    state.currentRecipe.steps.splice(Number(button.dataset.removeStep), 1);
    renderStepRows();
  }));
  wrapper.querySelectorAll("[data-up]").forEach((button) => bindAction(button, () => moveStep(Number(button.dataset.up), -1)));
  wrapper.querySelectorAll("[data-down]").forEach((button) => bindAction(button, () => moveStep(Number(button.dataset.down), 1)));
}

function moveStep(index, delta) {
  const next = index + delta;
  if (next < 0 || next >= state.currentRecipe.steps.length) return;
  const [step] = state.currentRecipe.steps.splice(index, 1);
  state.currentRecipe.steps.splice(next, 0, step);
  renderStepRows();
}

function collectRecipe(recalculate = true) {
  if (isResinBlendRecipe()) return collectResinBlendRecipe(recalculate);
  content.querySelectorAll("[name]").forEach((input) => {
    state.currentRecipe[input.name] = input.type === "number" ? Number(input.value) : input.value;
  });
  if (state.currentRecipe._formulaQtyEdited) {
    const formulaTotal = (state.currentRecipe.ingredients || []).reduce((sum, item) => sum + numeric(item.formula_qty), 0);
    (state.currentRecipe.ingredients || []).forEach((item) => {
      item.formula_percent = formulaTotal > 0 ? numeric(item.formula_qty) / formulaTotal : 0;
      delete item._formulaPercentEdited;
    });
  } else {
    (state.currentRecipe.ingredients || []).forEach((item, index) => {
      if (item._formulaPercentEdited) mirrorFormulaField(index, "formula_percent");
      delete item._formulaPercentEdited;
    });
  }
  delete state.currentRecipe._formulaQtyEdited;
  syncVapeDistillateIngredient(state.currentRecipe);
  syncDistillateResinBlendIngredients(state.currentRecipe);
  state.currentRecipe.batch_unit = isVapeRecipe() ? "L" : "grams";
  state.currentRecipe.notes = content.querySelector("#notesField").value.split("\n").map((line) => line.trim()).filter(Boolean);
  state.currentRecipe.ingredients = (state.currentRecipe.ingredients || []).map((item, index) => ({ ...item, sort_order: index + 1 }));
  state.currentRecipe.steps = (state.currentRecipe.steps || []).map((step, index) => ({ ...step, sort_order: index + 1 }));
  if (!recalculate) return state.currentRecipe;
  state.currentRecipe.calculations = calculateClientRecipe(state.currentRecipe);
  state.currentRecipe.active_additives = state.currentRecipe.calculations.active_additives || state.currentRecipe.active_additives || [];
  if (!isVapeRecipe() && !isDistillateResinBlendRecipe() && state.currentRecipe.active_additives.length) {
    applyAdditiveCalculationsToMatches();
    state.currentRecipe.calculations = calculateClientRecipe(state.currentRecipe);
    state.currentRecipe.active_additives = state.currentRecipe.calculations.active_additives || state.currentRecipe.active_additives || [];
  }
  state.currentRecipe.ingredients = state.currentRecipe.calculations.ingredients;
  return state.currentRecipe;
}

function bindEditor() {
  const editorRequest = viewRequestSequence;
  if (!isResinBlendRecipe()) bindActiveAdditiveTool();
  content.querySelectorAll("#saveRecipe, #publishRecipe, #recalculate, #duplicateRecipe, #duplicateNewRecipe, #makeTemplate, #archiveRecipe, #deleteRecipe, #toggleFormulaLock, #unpublishRecipe").forEach((button) => { button.dataset.writeAction = ""; });

  bindAction(content.querySelector("#startPerJarBlend"), () => {
    const source = collectRecipe();
    const recipe = { ...blankRecipe(ResinBlend.TYPE), name: source.name,
      product_type: source.product_type, flavor: source.flavor,
      expected_production_date: source.expected_production_date,
      notes: [...(source.notes || [])], steps: (source.steps || []).map((step) => ({ instruction_text: step.instruction_text })) };
    return renderEditor(null, recipe, "draft");
  });

  bindAction(content.querySelector("#toggleFormulaLock"), async () => {
    const readOnly = state.editorMode === "published-view" || state.editorMode === "template-view";
    const recipe = readOnly ? state.currentRecipe : collectRecipe(false);
    const mode = readOnly ? (recipe.status === "Template" ? "template-edit" : "published-edit") : state.editorMode;
    recipe.copy_lock_formula = readOnly ? false : !recipe.copy_lock_formula;
    await renderEditor(recipe.id, recipe, mode);
    showToast(recipe.copy_lock_formula ? "Formula locked. Save to keep this change." : "Formula unlocked. You can now add, edit, or remove ingredients.");
  });

  content.querySelectorAll("[name]").forEach((input) => {
    const updateHeader = () => {
      state.currentRecipe[input.name] = input.type === "number" ? Number(input.value) : input.value;
      if (isResinBlendRecipe()) { updateResinBlendResult(); return; }
      syncVapeDistillateIngredient(state.currentRecipe);
      syncDistillateResinBlendIngredients(state.currentRecipe);
      state.currentRecipe.batch_unit = isVapeRecipe() ? "L" : "grams";
      markCalculationsPending();
    };
    input.addEventListener(input.tagName === "SELECT" ? "change" : "input", updateHeader);
  });

  bindAction(content.querySelector("#editPublished"), () => {
    return renderEditor(state.currentRecipe.id, state.currentRecipe, "published-edit");
  });
  bindAction(content.querySelector("#editTemplate"), () => {
    return renderEditor(state.currentRecipe.id, state.currentRecipe, "template-edit");
  });
  bindAction(content.querySelector("#unpublishRecipe"), () => unpublishRecipeFromUi(state.currentRecipe.id));
  bindAction(content.querySelector("#exportTemplateRecipe"), () => {
    window.location.href = `/api/recipes/${state.currentRecipe.id}/template-export`;
  });
  bindAction(content.querySelector("#closeWithoutSaving"), () => {
    if (!window.confirm("Close without saving changes?")) return;
    showToast("Closed without saving.");
    return renderDashboard();
  });
  bindAction(content.querySelector("#deleteRecipe"), async () => {
    if (!window.confirm("Delete this recipe and its published versions?")) return;
    await api(`/api/recipes/${state.currentRecipe.id}`, { method: "DELETE" });
    if (editorRequest !== viewRequestSequence) return;
    showToast("Recipe deleted.");
    return renderDashboard();
  });
  bindAction(content.querySelector("#addIngredient"), () => {
    state.currentRecipe.ingredients.push({ ingredient_type: "", ingredient_name: "", unit: isVapeRecipe() ? "L" : "grams", formula_qty: 0, formula_percent: 0, batch_qty: 0 });
    renderIngredientRows();
    markCalculationsPending();
  });
  bindAction(content.querySelector("#addStep"), () => {
    state.currentRecipe.steps.push({ instruction_text: "" });
    renderStepRows();
  });
  bindAction(content.querySelector("#saveRecipe"), async () => {
    const payload = collectRecipe();
    const savedAsNewDocument = !payload.id && Boolean(payload.copied_from_recipe_id);
    const saved = payload.id
      ? await api(`/api/recipes/${payload.id}`, { method: "PUT", body: payload })
      : await api("/api/recipes", { method: "POST", body: payload });
    if (editorRequest !== viewRequestSequence) return;
    const savedPublishedRecord = state.editorMode === "published-edit" || state.editorMode === "template-edit";
    showToast(savedPublishedRecord ? "Changes saved." : savedAsNewDocument ? "New document saved." : payload.status === "Template" ? "Template saved." : "Draft saved.");
    if (savedPublishedRecord) {
      return renderEditor(saved.id, saved, saved.status === "Template" ? "template-view" : "published-view");
    } else {
      return renderDashboard();
    }
  });
  bindAction(content.querySelector("#recalculate"), () => {
    collectRecipe();
    refreshCalculationDisplay(true, false);
    showToast("Recipe recalculated. Select Save to keep your changes.");
  });
  bindAction(content.querySelector("#duplicateRecipe"), () => openRecipeCopy(collectRecipe(false)));
  bindAction(content.querySelector("#duplicateNewRecipe"), () => openRecipeCopy(collectRecipe(false), true));
  bindAction(content.querySelector("#makeTemplate"), async () => {
    const payload = collectRecipe();
    const identity = await promptTemplateIdentity(payload);
    if (!identity) return;
    const templatePayload = {
      ...payload,
      id: undefined,
      name: identity.name,
      current_version: identity.version,
      status: "Template",
      has_unpublished_changes: false,
      copied_from_recipe_id: payload.id || payload.copied_from_recipe_id || null,
      copy_lock_formula: true,
      is_new_recipe_duplicate: false
    };
    await api("/api/recipes", { method: "POST", body: templatePayload });
    if (editorRequest !== viewRequestSequence) return;
    showToast("New template created.");
    return renderDashboard();
  });
  bindAction(content.querySelector("#publishRecipe"), async () => {
    const payload = collectRecipe();
    if (isResinBlendRecipe(payload) && !payload.calculations.valid) {
      showToast(payload.calculations.errors.join(" "));
      return;
    }
    if (!payload.expected_production_date) {
      showToast("Expected production date is required before publishing.");
      return;
    }
    const saved = await api(`/api/recipes/${payload.id}`, { method: "PUT", body: payload });
    if (editorRequest !== viewRequestSequence) return;
    const publishedBy = window.prompt("Published by", "Production") || "Production";
    const published = await api(`/api/recipes/${saved.id}/publish`, { method: "POST", body: { published_by: publishedBy } });
    if (editorRequest !== viewRequestSequence) return;
    state.recipes = state.recipes.filter((recipe) => recipe.id !== published.id).concat(published);
    showToast(`Published ${published.current_version}.`);
    return renderDashboard();
  });
  bindAction(content.querySelector("#archiveRecipe"), async () => {
    await api(`/api/recipes/${state.currentRecipe.id}/archive`, { method: "PATCH", body: {} });
    if (editorRequest !== viewRequestSequence) return;
    showToast("Recipe archived.");
    return renderDashboard("Archived");
  });
  bindAction(content.querySelector("#previewCard"), () => renderCards(state.currentRecipe.id));
}

async function renderImport() {
  const viewRequest = beginView();
  state.view = "import";
  await loadIngredientsMaster();
  if (viewRequest !== viewRequestSequence) return;
  setPage("Import Spreadsheet", "Upload XLSX files, review normalized recipe variants, correct fields, then create draft recipes.");
  content.innerHTML = `
    <section class="section">
      <form id="uploadForm" class="toolbar">
        <input type="file" name="workbook" accept=".xlsx" required>
        <button class="primary">Upload and Preview</button>
      </form>
    </section>
    <section class="section">
      <div class="section-header">
        <div>
          <h2>Import Template</h2>
          <p class="helper">Load an exported recipe template file from another location. The imported recipe will be saved as a locked Template.</p>
        </div>
      </div>
      <form id="templateImportForm" class="toolbar">
        <input type="file" name="template" accept=".json,.recipe-template,.recipe-template.json,application/json,.pdf" required>
        <button class="primary">Import Template File</button>
      </form>
      <p class="helper">Use the Export Template button on a template card. Printable PDFs can be saved for people, but the import needs the exported template data file.</p>
    </section>
    ${ingredientOptionsMarkup()}
    <div id="previewArea"></div>
  `;
  bindSubmit(content.querySelector("#uploadForm"), async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    state.importPreview = await api("/api/import/xlsx", { method: "POST", body: form });
    state.selectedImportIndexes = new Set(state.importPreview.recipes.map((_, index) => index));
    renderImportPreview();
  });
  bindSubmit(content.querySelector("#templateImportForm"), async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const template = await api("/api/templates/import", { method: "POST", body: form });
    showToast(`${template.name} imported as a template.`);
    return renderDashboard("Template");
  });
}

function renderImportPreview() {
  const preview = state.importPreview;
  const area = content.querySelector("#previewArea");
  area.innerHTML = `
    <section class="section">
      <div class="section-header">
        <div>
          <h2>${preview.original_filename}</h2>
          <p>Detected format: ${preview.detected_format}. Sheets: ${preview.sheet_names.join(", ")}</p>
        </div>
        <button id="confirmImport" class="primary">Create Draft Recipes</button>
      </div>
      ${preview.recipes.map((recipe, index) => `
        <article class="recipe-card import-card" data-index="${index}">
          <label><input type="checkbox" data-select-import="${index}" ${state.selectedImportIndexes.has(index) ? "checked" : ""}> Import this variant</label>
          <div class="grid">
            ${importField(index, "name", "Recipe name", recipe.name)}
            ${importField(index, "product_type", "Product type", recipe.product_type)}
            ${importField(index, "flavor", "Flavor", recipe.flavor)}
            ${importField(index, "expected_production_date", "Expected production date", recipe.expected_production_date || "", "date")}
            ${importSelectField(index, "batch_size_mode", "Batch size means", recipe.batch_size_mode || "grams", [["grams", "Total batch size in grams"], ["units", "Units to make"]])}
            ${importField(index, "batch_size", "Batch size", recipe.batch_size, "number")}
            ${importField(index, "unit_weight", "Weight per unit", recipe.unit_weight, "number")}
          </div>
          ${(recipe.active_additives || []).length ? `
            <div class="table-wrap active-additive-wrap">
              <table class="active-additive-table">
                <thead><tr><th>Additive</th><th>Basis</th><th>Metrc #</th><th>Target mg/unit</th><th>Potency %</th><th>mg/g concentrate</th><th>g/unit</th><th>Units</th><th>Match to recipe ingredient</th></tr></thead>
                <tbody>
                  ${(recipe.active_additives || []).map((row, additiveIndex) => `
                    <tr>
                      <td><select data-import-additive="${index}" data-additive-index="${additiveIndex}" data-additive-field="ingredient_name">${ingredientNameOptions(row.ingredient_name || "")}</select></td>
                      <td><select data-import-additive="${index}" data-additive-index="${additiveIndex}" data-additive-field="concentration_type">${concentrationTypeOptions(row.concentration_type || "percent")}</select></td>
                      <td><input data-import-additive="${index}" data-additive-index="${additiveIndex}" data-additive-field="metrc_number" value="${escapeHtml(row.metrc_number || row.metrc || "")}" placeholder="Optional"></td>
                      <td><input type="number" step="any" data-import-additive="${index}" data-additive-index="${additiveIndex}" data-additive-field="${row.concentration_type === "mg_per_unit" ? "mg_per_unit" : "target_mg_per_unit"}" value="${escapeHtml(row.concentration_type === "mg_per_unit" ? row.mg_per_unit ?? row.target_mg_per_unit ?? "" : row.target_mg_per_unit ?? "")}"></td>
                      <td><input type="number" step="any" data-import-additive="${index}" data-additive-index="${additiveIndex}" data-additive-field="potency_percent" value="${escapeHtml(row.potency_percent ?? "")}" ${row.concentration_type === "mg_per_unit" ? "disabled" : ""}></td>
                      <td><input type="number" step="any" data-import-additive="${index}" data-additive-index="${additiveIndex}" data-additive-field="mg_per_g" value="${escapeHtml(row.mg_per_g ?? "")}" ${row.concentration_type === "mg_per_unit" ? "" : "disabled"}></td>
                      <td><input type="number" step="any" data-import-additive="${index}" data-additive-index="${additiveIndex}" data-additive-field="grams_per_unit" value="${escapeHtml(row.grams_per_unit ?? "")}" ${row.concentration_type === "mg_per_unit" ? "" : "disabled"}></td>
                      <td><input type="number" step="any" data-import-additive="${index}" data-additive-index="${additiveIndex}" data-additive-field="unit_count" value="${escapeHtml(row.unit_count ?? "")}" ${row.concentration_type === "mg_per_unit" ? "" : "disabled"}></td>
                      <td><select data-import-additive="${index}" data-additive-index="${additiveIndex}" data-additive-field="ingredient_index">${existingImportIngredientOptions(recipe, row.ingredient_index ?? "")}</select></td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
          ` : ""}
          <details>
            <summary>${recipe.ingredients.length} ingredients, ${recipe.steps.length} SOP steps</summary>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Type</th><th>Name</th><th>Formula %</th><th>Batch qty</th><th>Unit</th><th>Vendor</th></tr></thead>
                <tbody>
                  ${recipe.ingredients.map((item, ingredientIndex) => `
                    <tr class="${item.match_status === "review" ? "match-review" : ""}">
                      <td><select data-import-ingredient="${index}" data-ingredient-index="${ingredientIndex}" data-ingredient-field="ingredient_type">${typeOptions(item.ingredient_type || "")}</select></td>
                      <td>
                        <select data-import-ingredient="${index}" data-ingredient-index="${ingredientIndex}" data-ingredient-field="ingredient_name">${ingredientNameOptions(item.ingredient_name || "")}</select>
                        ${item.match_status === "review" ? `<div class="match-alert">Review match. Imported as "${escapeHtml(item.original_ingredient_name || "")}".</div>` : ""}
                      </td>
                      <td><input type="number" step="any" data-import-ingredient="${index}" data-ingredient-index="${ingredientIndex}" data-ingredient-field="formula_percent" value="${item.formula_percent || 0}"></td>
                      <td><input type="number" step="any" data-import-ingredient="${index}" data-ingredient-index="${ingredientIndex}" data-ingredient-field="batch_qty" value="${item.batch_qty || 0}"></td>
                      <td><input data-import-ingredient="${index}" data-ingredient-index="${ingredientIndex}" data-ingredient-field="unit" value="${escapeHtml(item.unit || "")}"></td>
                      <td><input data-import-ingredient="${index}" data-ingredient-index="${ingredientIndex}" data-ingredient-field="vendor" value="${escapeHtml(item.vendor || "")}"></td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
            <h3>SOP Steps</h3>
            ${(recipe.steps || []).map((step, stepIndex) => `
              <textarea data-import-step="${index}" data-step-index="${stepIndex}">${step.instruction_text || ""}</textarea>
            `).join("")}
            <textarea data-import-notes="${index}">${(recipe.notes || []).join("\n")}</textarea>
          </details>
        </article>
      `).join("")}
    </section>
  `;
  area.querySelectorAll("[data-select-import]").forEach((input) => input.addEventListener("change", () => {
    const index = Number(input.dataset.selectImport);
    if (input.checked) state.selectedImportIndexes.add(index);
    else state.selectedImportIndexes.delete(index);
  }));
  area.querySelectorAll("[data-import-field]").forEach((input) => input.addEventListener("input", () => {
    const recipe = preview.recipes[Number(input.dataset.index)];
    recipe[input.dataset.importField] = input.type === "number" ? Number(input.value) : input.value;
  }));
  area.querySelectorAll("[data-import-select]").forEach((select) => select.addEventListener("change", () => {
    const recipe = preview.recipes[Number(select.dataset.index)];
    recipe[select.dataset.importSelect] = select.value;
  }));
  area.querySelectorAll("[data-import-notes]").forEach((textarea) => textarea.addEventListener("input", () => {
    preview.recipes[Number(textarea.dataset.importNotes)].notes = textarea.value.split("\n").filter(Boolean);
  }));
  area.querySelectorAll("[data-import-ingredient]").forEach((input) => {
    const updateImportIngredient = () => {
    const recipe = preview.recipes[Number(input.dataset.importIngredient)];
    const ingredient = recipe.ingredients[Number(input.dataset.ingredientIndex)];
    ingredient[input.dataset.ingredientField] = input.type === "number" ? Number(input.value) : input.value;
    if (input.dataset.ingredientField === "ingredient_name") {
      const master = masterIngredientByName(input.value);
      if (master) {
        applyMasterIngredientDefaults(ingredient, master);
        const typeSelect = input.closest("tr")?.querySelector('[data-ingredient-field="ingredient_type"]');
        const unitInput = input.closest("tr")?.querySelector('[data-ingredient-field="unit"]');
        if (typeSelect) typeSelect.value = ingredient.ingredient_type || "";
        if (unitInput) unitInput.value = ingredient.unit || "";
      }
      ingredient.match_status = "matched";
      ingredient.match_confidence = 1;
      input.closest("tr")?.classList.remove("match-review");
      input.parentElement.querySelector(".match-alert")?.remove();
    }
    };
    input.addEventListener(input.tagName === "SELECT" ? "change" : "input", updateImportIngredient);
  });
  area.querySelectorAll("[data-import-additive]").forEach((input) => {
    const updateImportAdditive = () => {
      const recipe = preview.recipes[Number(input.dataset.importAdditive)];
      const additive = recipe.active_additives[Number(input.dataset.additiveIndex)];
      additive[input.dataset.additiveField] = input.type === "number" ? Number(input.value) : input.value;
      if (input.dataset.additiveField === "ingredient_index") {
        const ingredient = recipe.ingredients[Number(additive.ingredient_index)];
        if (ingredient) additive.ingredient_name = ingredient.ingredient_name || additive.ingredient_name || "";
      }
      if (input.dataset.additiveField === "concentration_type") {
        if (additive.concentration_type === "mg_per_unit" && !additive.mg_per_unit) {
          additive.mg_per_unit = additive.target_mg_per_unit || "";
        }
        renderImportPreview();
      }
    };
    input.addEventListener(input.tagName === "SELECT" ? "change" : "input", updateImportAdditive);
  });
  area.querySelectorAll("[data-import-step]").forEach((textarea) => textarea.addEventListener("input", () => {
    const recipe = preview.recipes[Number(textarea.dataset.importStep)];
    recipe.steps[Number(textarea.dataset.stepIndex)].instruction_text = textarea.value;
  }));
  bindAction(area.querySelector("#confirmImport"), async () => {
    const recipes = preview.recipes.filter((_, index) => state.selectedImportIndexes.has(index));
    const result = await api("/api/import/confirm", { method: "POST", body: { import_job_id: preview.import_job_id, recipes } });
    showToast(`${result.recipes.length} draft recipe(s) created.`);
    return renderEditor(result.recipes[0].id);
  });
}

function importField(index, name, label, value, type = "text") {
  return `<label>${label}<input data-index="${index}" data-import-field="${name}" type="${type}" step="any" value="${escapeHtml(value ?? "")}"></label>`;
}

function importSelectField(index, name, label, value, options) {
  return `<label>${label}<select data-index="${index}" data-import-select="${name}">${options.map(([optionValue, text]) => `<option value="${optionValue}" ${optionValue === value ? "selected" : ""}>${text}</option>`).join("")}</select></label>`;
}

function existingImportIngredientOptions(recipe, value = "") {
  return `
    <option value="" ${value === "" ? "selected" : ""}>Select ingredient</option>
    ${(recipe.ingredients || []).map((item, index) => `<option value="${index}" ${String(index) === String(value) ? "selected" : ""}>${escapeHtml(item.ingredient_name || `Ingredient ${index + 1}`)}</option>`).join("")}
  `;
}

async function renderCards(recipeId = null) {
  const viewRequest = beginView();
  state.view = "cards";
  setPage("Published Calendar", "Select a production date to open the published recipe focus card.");
  if (recipeId) {
    const versions = await api(`/api/recipes/${recipeId}/versions`);
    if (viewRequest !== viewRequestSequence) return;
    if (!versions.length) {
      content.innerHTML = '<section class="section"><p>No published versions yet.</p></section>';
      return;
    }
    return renderVersionCard(versions[0].id);
  }
  if (!await loadRecipes({ status: "Published" }) || viewRequest !== viewRequestSequence) return;
  renderPublishedCalendar(monthKey(state.recipes[0]?.expected_production_date || isoToday()));
}

function renderPublishedCalendar(activeMonth) {
  beginView();
  const [year, month] = activeMonth.split("-").map(Number);
  const first = new Date(year, month - 1, 1);
  const daysInMonth = new Date(year, month, 0).getDate();
  const offset = first.getDay();
  const recipesByDate = new Map();
  state.recipes.forEach((recipe) => {
    const date = recipe.expected_production_date || recipe.updated_at?.slice(0, 10) || isoToday();
    if (monthKey(date) !== activeMonth) return;
    if (!recipesByDate.has(date)) recipesByDate.set(date, []);
    recipesByDate.get(date).push(recipe);
  });
  const prevMonth = month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
  const nextMonth = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
  const cells = [];
  for (let i = 0; i < offset; i += 1) cells.push('<div class="calendar-cell muted-cell"></div>');
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${activeMonth}-${String(day).padStart(2, "0")}`;
    const recipes = recipesByDate.get(date) || [];
    cells.push(`
      <div class="calendar-cell" data-calendar-date="${date}">
        <div class="calendar-day">${day}</div>
        ${recipes.map((recipe) => `
          <button class="calendar-recipe" data-card-recipe="${recipe.id}" draggable="true" title="Open ${escapeHtml(recipe.name)} or drag to reschedule">
            <strong>${escapeHtml(recipe.name)}</strong>
            <span>${escapeHtml(recipe.current_version || "")}</span>
          </button>
        `).join("")}
      </div>
    `);
  }
  content.innerHTML = `
    <section class="section">
      <div class="section-header">
        <button id="prevMonth">‹ ${monthLabel(prevMonth)}</button>
        <div class="calendar-heading"><h2>${monthLabel(activeMonth)}</h2><p class="helper">Drag a recipe to another day to reschedule it.</p></div>
        <button id="nextMonth">${monthLabel(nextMonth)} ›</button>
      </div>
      <div class="calendar-weekdays">
        ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => `<div>${day}</div>`).join("")}
      </div>
      <div class="calendar-grid">${cells.join("")}</div>
    </section>
  `;
  bindAction(content.querySelector("#prevMonth"), () => renderPublishedCalendar(prevMonth));
  bindAction(content.querySelector("#nextMonth"), () => renderPublishedCalendar(nextMonth));
  content.querySelectorAll("[data-card-recipe]").forEach((button) => {
    bindAction(button, () => renderCards(button.dataset.cardRecipe));
  });
  bindCalendarDragAndDrop({
    cardSelector: "[data-card-recipe]",
    cellSelector: "[data-calendar-date]",
    recipeIdAttribute: "cardRecipe",
    dateAttribute: "calendarDate",
    afterMove: (date) => renderPublishedCalendar(monthKey(date))
  });
}

async function renderVersionCard(versionId) {
  const viewRequest = beginView();
  const version = await api(`/api/versions/${versionId}`);
  if (viewRequest !== viewRequestSequence) return;
  const recipe = version.recipe;
  const calculations = version.calculations;
  const y = yieldDisplay(calculations);
  const theoreticalBatchGrams = numeric(calculations.theoretical_batch_grams ?? calculations.total_batch_grams);
  const realBatchGrams = calculations.real_batch_grams === undefined || calculations.real_batch_grams === null
    ? theoreticalBatchGrams * 0.95
    : numeric(calculations.real_batch_grams);
  content.innerHTML = `
    <div class="toolbar no-print"><button onclick="window.print()" class="primary">Print Recipe Card</button><button id="downloadRecipePdf">Download PDF</button><button id="printIngredientsList">Printable Ingredients List</button><button id="unlockCardRecipe" class="primary">Unlock Formula / Edit Ingredients</button><button id="duplicateAndEditCard" class="primary">Duplicate &amp; Edit</button><button id="unpublishCardRecipe">Unpublish</button><button id="backCards">Back</button><button id="deleteCardRecipe" class="danger">Delete</button></div>
    <article class="card-page">
      <header class="section-header">
        <div>
          <h1>Company Recipe Card</h1>
          <p>${recipe.name}</p>
        </div>
        <div>
          <strong>${version.version_number}</strong>
          <p>${new Date(version.published_date).toLocaleString()}</p>
        </div>
      </header>
      ${isResinBlendRecipe(recipe) ? `<p>Production date: ${escapeHtml(recipe.expected_production_date || "Not recorded")} · Published by: ${escapeHtml(version.published_by || "")}</p>${renderResinBlendResult(recipe, calculations)}` : `
      <section class="grid">
        <div><strong>Product / Flavor</strong><p>${recipe.product_type || ""} ${recipe.flavor || ""}</p></div>
        <div><strong>Batch size input</strong><p>${batchInputLabel(recipe)}</p></div>
        <div><strong>Total batch grams</strong><p>${qty(calculations.total_batch_grams)} grams</p></div>
        <div><strong>Real yield</strong><p>${y.real}</p><span class="helper">Based on 5% loss.</span></div>
        <div><strong>Theoretical yield</strong><p>${y.theoretical}</p><span class="helper">No waste.</span></div>
        <div><strong>Production date</strong><p>${recipe.expected_production_date || ""}</p></div>
        <div><strong>Published by</strong><p>${version.published_by || ""}</p></div>
      </section>
      <h2>Ingredients</h2>
      <table>
        <thead><tr><th>Type</th><th>Ingredient</th><th>Formula Qty</th><th>Formula %</th><th>Unit</th><th>Batch Qty To Use</th></tr></thead>
        <tbody>${version.ingredients.map((item) => `<tr><td>${item.ingredient_type || ""}</td><td>${item.ingredient_name}</td><td>${qty(item.formula_qty)}</td><td>${pct(item.formula_percent)}</td><td>${item.unit || ""}</td><td class="batch-qty-display">${qty(item.batch_qty)}</td></tr>`).join("")}</tbody>
      </table>
      <h2>Calculation Summary</h2>
      <p>Formula total: ${qty(calculations.formula_total)} • Percent total: ${pct(calculations.percent_total)} • Batch total: ${qty(calculations.batch_total)}</p>
      <p>Real yield: ${y.real} based on 5% loss. Theoretical yield: ${y.theoretical} assuming no waste. Real batch grams: ${qty(realBatchGrams)} grams from ${qty(theoreticalBatchGrams)} theoretical grams.</p>
      ${recipe.recipe_card_type === "Vape"
        ? `<p>Vape terpene totals: ${qty(calculations.terpene_total_grams)} grams terpenes for ${pct(calculations.terpene_percent)} of a ${qty(calculations.final_batch_grams)} gram theoretical final batch.</p>`
        : `<p>Active/additive totals: ${qty(calculations.active_mass_per_unit_mg)} mg physical additive per unit across ${(calculations.active_additives || []).length} additive calculation(s); ${qty(calculations.active_ingredient_grams)} grams total additive.</p>`}
      ${(calculations.active_additives || []).length ? `
        <h2>Additive Stats</h2>
        <table>
          <thead><tr><th>Additive</th><th>Basis</th><th>% of Additive</th><th>Metrc #</th><th>Calculated Grams</th></tr></thead>
          <tbody>${(calculations.active_additives || []).map((row) => `<tr><td>${escapeHtml(row.ingredient_name || "")}</td><td>${escapeHtml(row.concentration_type || "")}</td><td>${enteredPercent(row.potency_percent || row.recorded_percent)}</td><td>${escapeHtml(row.metrc_number || row.metrc || "")}</td><td>${qty(row.calculated_grams || 0)}</td></tr>`).join("")}</tbody>
        </table>
      ` : ""}
      ${(calculations.warnings || []).map((warning) => `<div class="warning">${warning}</div>`).join("")}
      `}
      <h2>SOP / Process Instructions</h2>
      <ol>${version.steps.map((step) => `<li>${step.instruction_text}</li>`).join("")}</ol>
      <h2>Notes</h2>
      <p>${(recipe.notes || []).join("<br>")}</p>
      <div class="signature-grid">
        <div class="signature-line">Prepared by / Date</div>
        <div class="signature-line">Reviewed by / Date</div>
      </div>
    </article>
  `;
  bindAction(content.querySelector("#downloadRecipePdf"), async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const response = await fetch(`/api/versions/${encodeURIComponent(versionId)}/pdf`);
      if (!response.ok) throw new Error("Unable to download the published recipe PDF. Please try again.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `${recipe.name || "recipe"}-${version.version_number || versionId}.pdf`.replace(/[/\\:*?"<>|]/g, "-");
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      showToast(error.message);
    } finally {
      button.disabled = false;
    }
  });
  bindAction(content.querySelector("#printIngredientsList"), () => renderPrintableIngredientList(version));
  bindAction(content.querySelector("#duplicateAndEditCard"), () => {
    const copy = {
      ...recipe,
      id: undefined,
      name: `${recipe.name} Copy`,
      status: "Draft",
      current_version: suggestNextVersion(version.version_number),
      has_unpublished_changes: false,
      copied_from_recipe_id: recipe.id,
      copy_lock_formula: false,
      is_new_recipe_duplicate: true,
      ingredients: version.ingredients.map((item) => ({ ...item, id: undefined, recipe_id: undefined })),
      steps: version.steps.map((step) => ({ ...step, id: undefined, recipe_id: undefined })),
      calculations: { ...calculations }
    };
    showToast("Published card duplicated. Edit it, then select Save as New Document.");
    return renderEditor(null, copy);
  });
  bindAction(content.querySelector("#unlockCardRecipe"), async () => {
    const current = await api(`/api/recipes/${recipe.id}`);
    current.copy_lock_formula = false;
    await renderEditor(current.id, current, current.status === "Published" ? "published-edit" : current.status === "Template" ? "template-edit" : "draft");
    showToast("Formula unlocked. Edit ingredients, then save your changes.");
  });
  bindAction(content.querySelector("#unpublishCardRecipe"), () => unpublishRecipeFromUi(recipe.id, "Draft"));
  bindAction(content.querySelector("#backCards"), () => renderCards());
  bindAction(content.querySelector("#deleteCardRecipe"), async () => {
    if (!window.confirm("Delete this recipe and any published versions?")) return;
    await api(`/api/recipes/${recipe.id}`, { method: "DELETE" });
    showToast("Recipe deleted.");
    return renderCards();
  });
}

function renderPrintableIngredientList(version) {
  beginView();
  const recipe = version.recipe;
  content.innerHTML = `
    <div class="toolbar no-print">
      <button onclick="window.print()" class="primary">Print Ingredients List</button>
      <button id="backToRecipeCard">Back To Recipe Card</button>
    </div>
    <article class="card-page ingredient-print-page">
      <header class="ingredient-print-header">
        <h1>Production Ingredient List</h1>
        <p>${escapeHtml(recipe.name || "")} ${version.version_number ? `• ${escapeHtml(version.version_number)}` : ""}</p>
      </header>
      <table class="ingredient-print-table">
        <thead>
          <tr>
            <th>Ingredient</th>
            <th>Recipe Name</th>
            <th>Input Grams Total</th>
            <th>Ingredient Amount Added Confirmation</th>
          </tr>
        </thead>
        <tbody>
          ${version.ingredients.map((item) => `
            <tr>
              <td>${escapeHtml(item.ingredient_name || "")}</td>
              <td>${escapeHtml(recipe.name || "")}</td>
              <td>${qty(item.batch_qty)} grams</td>
              <td class="handwrite-cell"></td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </article>
  `;
  bindAction(content.querySelector("#backToRecipeCard"), () => renderVersionCard(version.id));
}

async function renderIngredients(editIngredientId = null, forceRefresh = false) {
  const viewRequest = beginView();
  state.view = "ingredients";
  setPage("Ingredients", "Add, edit, and remove ingredients from the master list used by all recipe dropdowns.");
  await loadIngredientsMaster(forceRefresh);
  if (viewRequest !== viewRequestSequence) return;
  const ingredients = state.ingredientsMaster;
  const editing = editIngredientId ? ingredients.find((item) => item.id === Number(editIngredientId)) : null;
  content.innerHTML = `
    <section class="section">
      <div class="section-header">
        <div>
          <h2>${editing ? "Edit Master Ingredient" : "Add Master Ingredient"}</h2>
          <p class="helper">${editing ? `Editing ${escapeHtml(editing.ingredient_name)}. Existing published recipe snapshots will not be changed.` : "New ingredients are saved to the master list and become available in recipe dropdowns immediately."}</p>
        </div>
      </div>
      <form id="ingredientForm">
        <div class="grid">
          <label>Name
            <input name="ingredient_name" required placeholder="Ingredient name" value="${escapeHtml(editing?.ingredient_name || "")}">
          </label>
          <label>Type
            <select name="ingredient_type">${typeOptions(editing?.ingredient_type || "")}</select>
          </label>
          <label>Description
            <input name="description" placeholder="Description, INCI, or supplier notes" value="${escapeHtml(editing?.description || "")}">
          </label>
          <label>Recipe unit
            <input name="default_unit" value="${escapeHtml(editing?.default_unit || "grams")}">
          </label>
          <label>Inventory unit of measure
            <input name="unit_of_measure" placeholder="10kg Box, Gram, Gallon" value="${escapeHtml(editing?.unit_of_measure || "")}">
          </label>
          <label>Grams conversion
            <input name="grams_conversion" type="number" step="any" min="0" value="${editing?.grams_conversion || editing?.default_grams_conversion || 1}">
          </label>
          <label>Default vendor
            <input name="default_vendor" placeholder="Vendor" value="${escapeHtml(editing?.default_vendor || "")}">
          </label>
          <label>Default cost
            <input name="default_cost" type="number" step="any" min="0" value="${editing?.default_cost || 0}">
          </label>
          <label>Source
            <input name="source" value="${escapeHtml(editing?.source || "Manual Entry")}">
          </label>
        </div>
        <label class="full-field">Notes
          <textarea name="notes" placeholder="Internal notes">${escapeHtml(editing?.notes || "")}</textarea>
        </label>
        <div class="toolbar">
          <button class="primary" type="submit">${editing ? "Save Changes" : "Save Ingredient"}</button>
          ${editing ? '<button id="cancelIngredientEdit" type="button">Cancel Edit</button>' : '<button type="reset">Clear</button>'}
        </div>
      </form>
    </section>
    <section class="section">
      <div class="section-header">
        <h2>Master Ingredient List</h2>
        <span class="helper">${ingredients.length} ingredients</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Type</th><th>Description</th><th>Inventory unit of measure</th><th>Grams conversion</th><th>Recipe unit</th><th>Default vendor</th><th>Default cost</th><th>Source</th><th>Notes</th><th>Actions</th></tr></thead>
          <tbody>${ingredients.map((item) => `<tr><td>${escapeHtml(item.ingredient_name)}</td><td>${escapeHtml(item.ingredient_type || "")}</td><td>${escapeHtml(item.description || "")}</td><td>${escapeHtml(item.unit_of_measure || "")}</td><td>${qty(item.grams_conversion || item.default_grams_conversion || 1)}</td><td>${escapeHtml(item.default_unit || "grams")}</td><td>${escapeHtml(item.default_vendor || "")}</td><td>${qty(item.default_cost || 0)}</td><td>${escapeHtml(item.source || "")}</td><td>${escapeHtml(item.notes || "")}</td><td><div class="toolbar"><button type="button" data-edit-ingredient="${item.id}">Edit</button><button type="button" class="danger" data-delete-ingredient="${item.id}" data-ingredient-name="${escapeHtml(item.ingredient_name)}">Delete</button></div></td></tr>`).join("")}</tbody>
        </table>
      </div>
    </section>
  `;
  bindSubmit(content.querySelector("#ingredientForm"), async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    payload.grams_conversion = Number(payload.grams_conversion || 1);
    payload.default_grams_conversion = payload.grams_conversion;
    payload.default_cost = Number(payload.default_cost || 0);
    const saved = await api(editing ? `/api/ingredients/${editing.id}` : "/api/ingredients", { method: editing ? "PUT" : "POST", body: payload });
    ingredientsLoaded = false;
    showToast(`${saved.ingredient_name} ${editing ? "updated" : "added to master ingredients"}.`);
    await renderIngredients();
  });
  bindAction(content.querySelector("#cancelIngredientEdit"), () => renderIngredients());
  content.querySelectorAll("[data-edit-ingredient]").forEach((button) => bindAction(button, async () => {
    await renderIngredients(button.dataset.editIngredient);
    content.querySelector("#ingredientForm")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  content.querySelectorAll("[data-delete-ingredient]").forEach((button) => bindAction(button, async () => {
    const name = button.dataset.ingredientName;
    if (!window.confirm(`Delete ${name} from the master ingredient list? Existing recipes that use it will not be changed.`)) return;
    try {
      await api(`/api/ingredients/${button.dataset.deleteIngredient}`, { method: "DELETE" });
      state.ingredientsMaster = []; ingredientsLoaded = false;
      showToast(`${name} deleted from master ingredients.`);
      await renderIngredients();
    } catch (error) {
      showToast(error.message);
    }
  }));
}

async function renderProductionItems() {
  const viewRequest = beginView();
  state.view = "productionItems";
  setPage("Production Items", "Add and review finished production items for this location.");
  content.innerHTML = `
    <section class="section">
      <div class="section-header">
        <div>
          <h2>Add Production Item</h2>
          <p class="helper">Use this list for finished products that production will make at this location.</p>
        </div>
      </div>
      <form id="productionItemForm">
        <div class="grid">
          <label>Item name
            <input name="item_name" required placeholder="Finished product name">
          </label>
          <label>Recipe card type
            <select name="recipe_card_type">
              <option>Edible/Topical</option>
              <option>Vape</option>
              <option>Distillate/Resin Blend</option>
              <option>Resin Blend Calculator</option>
            </select>
          </label>
          <label>Product type
            <input name="product_type" placeholder="Gummy, topical, vape, etc.">
          </label>
          <label>Flavor
            <input name="flavor" placeholder="Flavor or variant">
          </label>
          <label>SKU / item code
            <input name="sku" placeholder="Internal SKU">
          </label>
          <label>Default batch size
            <input name="default_batch_size" type="number" step="any" min="0" value="0">
          </label>
          <label>Batch unit
            <input name="default_batch_unit" value="grams">
          </label>
          <label>Default unit weight
            <input name="default_unit_weight" type="number" step="any" min="0" value="0">
          </label>
          <label>Unit weight unit
            <input name="unit_weight_unit" value="grams">
          </label>
          <label>Location
            <input name="location" placeholder="IL, NY, or facility name">
          </label>
          <label>Source
            <input name="source" value="Manual Entry">
          </label>
        </div>
        <label class="full-field">Notes
          <textarea name="notes" placeholder="Internal production notes"></textarea>
        </label>
        <div class="toolbar">
          <button class="primary" type="submit">Save Production Item</button>
          <button type="reset">Clear</button>
        </div>
      </form>
    </section>
    <div id="productionItemList" role="status">Loading production items…</div>
  `;
  bindSubmit(content.querySelector("#productionItemForm"), async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    payload.default_batch_size = Number(payload.default_batch_size || 0);
    payload.default_unit_weight = Number(payload.default_unit_weight || 0);
    const saved = await api("/api/production-items", { method: "POST", body: payload });
    showToast(`${saved.item_name} added to production items.`);
    await renderProductionItems();
  });
  const loadList = async () => {
    const host = content.querySelector("#productionItemList");
    try {
      const items = await api("/api/production-items");
      if (viewRequest !== viewRequestSequence) return;
      host.innerHTML = `    <section class="section">
      <div class="section-header">
        <h2>Production Item List</h2>
        <span class="helper">${items.length} items</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Item</th><th>Card type</th><th>Product type</th><th>Flavor</th><th>SKU</th><th>Batch size</th><th>Unit weight</th><th>Location</th><th>Source</th><th>Notes</th></tr></thead>
          <tbody>${items.map((item) => `<tr><td>${escapeHtml(item.item_name)}</td><td>${escapeHtml(item.recipe_card_type || "Edible/Topical")}</td><td>${escapeHtml(item.product_type || "")}</td><td>${escapeHtml(item.flavor || "")}</td><td>${escapeHtml(item.sku || "")}</td><td>${qty(item.default_batch_size || 0)} ${escapeHtml(item.default_batch_unit || "")}</td><td>${qty(item.default_unit_weight || 0)} ${escapeHtml(item.unit_weight_unit || "")}</td><td>${escapeHtml(item.location || "")}</td><td>${escapeHtml(item.source || "")}</td><td>${escapeHtml(item.notes || "")}</td></tr>`).join("")}</tbody>
        </table>
      </div>
    </section>
`;
    } catch (error) {
      if (viewRequest !== viewRequestSequence) return;
      host.innerHTML = '<p>Could not load production items.</p><button type="button">Retry</button>';
      bindAction(host.querySelector("button"), loadList);
    }
  };
  void loadList();
}

async function renderSettings() {
  const viewRequest = beginView();
  state.view = "settings";
  setPage("Settings", "Production calculation limits and future deployment settings.");
  const settings = await api("/api/settings");
  if (viewRequest !== viewRequestSequence) return;
  content.innerHTML = `
    <section class="section">
      <label>Additive percent warning limit
        <span class="helper">Default is 4%. Ingredients named additive, concentrate, or active warn above this value.</span>
        <input id="additiveLimit" type="number" step="any" value="${settings.additive_percent_limit || 4}">
      </label>
      <div class="toolbar"><button id="saveSettings" class="primary">Save Settings</button></div>
    </section>
  `;
  bindAction(content.querySelector("#saveSettings"), async () => {
    await api("/api/settings", { method: "PUT", body: { additive_percent_limit: content.querySelector("#additiveLimit").value } });
    showToast("Settings saved.");
  });
}

document.querySelectorAll(".nav").forEach((button) => bindAction(button, () => {
  if (button.dataset.view === "dashboard") return renderDashboard();
  if (button.dataset.view === "import") return renderImport();
  if (button.dataset.view === "drafts") return renderDashboard("Draft");
  if (button.dataset.view === "cards") return renderCards();
  if (button.dataset.view === "archived") return renderDashboard("Archived");
  if (button.dataset.view === "ingredients") return renderIngredients(null, true);
  if (button.dataset.view === "productionItems") return renderProductionItems();
  if (button.dataset.view === "settings") return renderSettings();
}));

bindAction(document.querySelector("#newRecipeBtn"), () => renderNewRecipeChoice());
bindAction(document.querySelector("#importShortcutBtn"), () => renderImport());

// PWA install UI: browsers expose the native prompt differently, so the dialog always provides usable instructions.
let deferredInstallPrompt = null;
const pwaInstallButton = document.querySelector("#pwaInstallHelp");
const pwaInstallLabel = document.querySelector("#pwaInstallLabel");
const pwaInstallDialog = document.querySelector("#pwaInstallDialog");
const pwaInstallStatus = document.querySelector("#pwaInstallStatus");
const pwaInstallInstructions = document.querySelector("#pwaInstallInstructions");
const runPwaInstallButton = document.querySelector("#runPwaInstall");

function isPwaInstalled() {
  return window.matchMedia("(display-mode: standalone)").matches
    || window.navigator.standalone === true
    || window.localStorage.getItem("recipeManagerPwaInstalled") === "true";
}

function refreshPwaInstallState() {
  const installed = isPwaInstalled();
  pwaInstallLabel.textContent = installed ? "Downloaded" : "Download";
  pwaInstallButton.classList.toggle("downloaded", installed);
  pwaInstallButton.setAttribute("aria-label", installed ? "Recipe Manager is downloaded" : "Download Recipe Manager");
}

function closePwaInstallDialog() {
  pwaInstallDialog.classList.add("hidden");
  pwaInstallButton.focus();
}

function openPwaInstallDialog() {
  const installed = isPwaInstalled();
  const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
  pwaInstallStatus.textContent = installed
    ? "Recipe Manager is already downloaded on this device."
    : "Install this internal app directly from your browser—no app store is required.";
  runPwaInstallButton.classList.toggle("hidden", installed || !deferredInstallPrompt);
  if (installed) {
    pwaInstallInstructions.innerHTML = "<p>Open Recipe Manager from its Home Screen or app-drawer icon for the standalone app experience.</p>";
  } else if (isIos) {
    pwaInstallInstructions.innerHTML = `
      <ol>
        <li>Open this page in <strong>Safari</strong>.</li>
        <li>Tap the <strong>Share</strong> button.</li>
        <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
        <li>Tap <strong>Add</strong>, then launch Recipe Manager from the new icon.</li>
      </ol>`;
  } else if (deferredInstallPrompt) {
    pwaInstallInstructions.innerHTML = "<p>Select <strong>Install App</strong> below and approve the browser installation prompt.</p>";
  } else {
    pwaInstallInstructions.innerHTML = `
      <ol>
        <li>Open your browser menu.</li>
        <li>Select <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
        <li>Confirm, then launch Recipe Manager from its new icon.</li>
      </ol>`;
  }
  pwaInstallDialog.classList.remove("hidden");
  document.querySelector("#closePwaInstallDialog").focus();
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
});

window.addEventListener("appinstalled", () => {
  window.localStorage.setItem("recipeManagerPwaInstalled", "true");
  deferredInstallPrompt = null;
  refreshPwaInstallState();
  if (!pwaInstallDialog.classList.contains("hidden")) openPwaInstallDialog();
});

pwaInstallButton.addEventListener("click", openPwaInstallDialog);
bindAction(document.querySelector("#closePwaInstallDialog"), closePwaInstallDialog);
bindAction(document.querySelector("#donePwaInstall"), closePwaInstallDialog);
pwaInstallDialog.addEventListener("click", (event) => {
  if (event.target === pwaInstallDialog) closePwaInstallDialog();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !pwaInstallDialog.classList.contains("hidden")) closePwaInstallDialog();
});
bindAction(runPwaInstallButton, async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  const choice = await deferredInstallPrompt.userChoice;
  if (choice.outcome === "accepted") {
    window.localStorage.setItem("recipeManagerPwaInstalled", "true");
  }
  deferredInstallPrompt = null;
  refreshPwaInstallState();
  openPwaInstallDialog();
});

refreshPwaInstallState();
document.querySelectorAll(".location-nav__toggle-button").forEach((button) => {
  bindAction(button, () => {
    const selectedLocation = button.dataset.location;
    document.querySelectorAll(".location-nav__toggle-button").forEach((toggleButton) => {
      const isSelected = toggleButton.dataset.location === selectedLocation;
      toggleButton.classList.toggle("active", isSelected);
      toggleButton.setAttribute("aria-pressed", String(isSelected));
    });
    document.querySelectorAll("[data-location-links]").forEach((linkGroup) => {
      linkGroup.hidden = linkGroup.dataset.locationLinks !== selectedLocation;
    });
  });
});

// Register the PWA service worker after the app starts; API calls remain live because the worker skips /api routes.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js").catch((err) => {
      console.warn("Service worker registration failed", err);
    });
  });
}

renderDashboard().catch((error) => showToast(error.message));
