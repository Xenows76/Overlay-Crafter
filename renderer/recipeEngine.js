/* recipeEngine.js — moteur de données items/recettes + agrégation
 * - Charge items depuis CSV/JSON (tolérant, BOM/accents, entêtes/alias)
 * - Charge recettes depuis CSV (2 formats) ou JSON
 * - Trouve id par nom (case-insensitive, accents tolérés via entêtes)
 * - Agrège les ressources (mode récursif ou non), avec anti-cycle
 */

const RecipeEngine = (() => {
  // ===============================
  // Stores en mémoire
  // ===============================
  const itemsById = new Map(); // id -> { id, name }
  const idByName = new Map();  // nameLower -> id
  const recipes = new Map();   // resultId -> { outputQty, ingredients: [{ id, qty }] }

  // ===============================
  // API de base
  // ===============================
  function reset() { itemsById.clear(); idByName.clear(); recipes.clear(); }

  function addItem({ id, name }) {
    const normId = String(id ?? '').trim();
    const normName = String(name ?? '').trim();
    if (!normId || !normName) return;
    itemsById.set(normId, { id: normId, name: normName });
    idByName.set(normName.toLowerCase(), normId);
  }

  function addRecipe({ resultId, outputQty = 1, ingredients }) {
    const rid = String(resultId ?? '').trim();
    if (!rid) return;
    const out = Number(outputQty) || 1;
    const ing = (ingredients || [])
      .map(x => ({ id: String(x.id ?? '').trim(), qty: Number(x.qty) || 0 }))
      .filter(x => x.id && x.qty > 0);
    recipes.set(rid, { outputQty: out, ingredients: ing });
  }

  function getItemName(id) { return itemsById.get(String(id))?.name || String(id); }
  function findIdByName(name) { return idByName.get(String(name ?? '').toLowerCase()) || null; }

  // ===============================
  // Chargement ITEMS
  // ===============================
  function loadItemsFromCSV(csvText) {
    const rows = parseCSV(csvText);
    if (!rows.length) throw new Error('items.csv vide');

    // Détection entêtes ou non
    const first = rows[0].map(x => String(x).trim());
    const hasHeaderHints = first.some(x => /id|name|nom|label|libell/i.test(x));

    let startIdx = 0;
    let idxId = 0, idxName = 1;

    if (hasHeaderHints) {
      const headers = first.map(normHeader);
      idxId   = findHeader(headers, ['id','item_id','code','ref','uid']);
      idxName = findHeader(headers, ['name','nom','label','libelle','libellé','item_name','item']);
      if (idxId === -1 || idxName === -1)
        throw new Error("items.csv: colonnes attendues `id` et `name` (alias acceptés).");
      startIdx = 1;
    } else {
      // Pas d’entêtes: assume 2 colonnes id,name
      if (first.length < 2) throw new Error("items.csv: format sans entêtes attendu sur 2 colonnes (id,name).");
      idxId = 0; idxName = 1; startIdx = 0;
    }

    for (let i = startIdx; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.every(v => !String(v).trim())) continue;
      addItem({ id: r[idxId], name: r[idxName] });
    }
  }

  function loadItemsFromJSON(jsonText) {
    const data = JSON.parse(stripBOM(jsonText));
    const arr = Array.isArray(data) ? data : data.items;
    if (!Array.isArray(arr)) throw new Error('items.json invalide (attendu: array ou { items: [...] })');
    for (const it of arr) addItem(it);
  }

  // ===============================
  // Chargement RECIPES
  // ===============================
  function loadRecipesFromCSV(csvText) {
    const rows = parseCSV(csvText);
    if (!rows.length) throw new Error('recipes.csv vide');

    const headerRaw = rows[0].map(x => String(x).trim());
    const headers = headerRaw.map(normHeader);

    // Format A (classique, une ligne par ingrédient)
    const idxResultA = findHeader(headers, ['result_id','result','output','item_craft','craft_id','id_resultat','resultat_id']);
    const idxIngA    = findHeader(headers, ['ingredient_id','ingredient','input_id','component_id','id_ingredient']);
    const idxQtyA    = findHeader(headers, ['ingredient_qty','qty','quantite','quantité','quantity','qte','amount']);
    const idxOutA    = findHeader(headers, ['output_qty','out_qty','produit_qty','quantite_sortie','quantité_sortie']);

    // Format B (compact: Item, Ingredients="16512x3;303x3")
    const idxItemB = findHeader(headers, ['item','result','resultat','result_id']);
    const idxIngsB = findHeader(headers, ['ingredients','composants','inputs']);

    const looksLikeA = (idxResultA !== -1 && idxIngA !== -1 && idxQtyA !== -1);
    const looksLikeB = (idxItemB !== -1 && idxIngsB !== -1);

    if (looksLikeA) {
      // ---------- Format A ----------
      const byResult = new Map();
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i]; if (!r || r.every(v => !String(v).trim())) continue;
        let resultId = String(r[idxResultA] ?? '').trim();
        const ingId  = String(r[idxIngA] ?? '').trim();
        const ingQty = Number(r[idxQtyA] ?? 0) || 0;
        const outQty = idxOutA !== -1 ? (Number(r[idxOutA] ?? 1) || 1) : 1;

        if (!resultId || !ingId || ingQty <= 0) continue;

        // Autoriser nom en lieu et place d’un id dans result
        if (!itemsById.has(resultId) && idByName.has(resultId.toLowerCase())) {
          resultId = idByName.get(resultId.toLowerCase());
        }

        if (!byResult.has(resultId)) byResult.set(resultId, { outputQty: outQty, ingredients: [] });
        const obj = byResult.get(resultId);
        obj.outputQty = outQty || obj.outputQty || 1;
        obj.ingredients.push({ id: ingId, qty: ingQty });
      }
      for (const [rid, def] of byResult.entries()) addRecipe({ resultId: rid, outputQty: def.outputQty, ingredients: def.ingredients });
      return;
    }

    if (looksLikeB) {
      // ---------- Format B ----------
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i]; if (!r || r.every(v => !String(v).trim())) continue;
        let resultId = String(r[idxItemB] ?? '').trim();
        const rawIngs = String(r[idxIngsB] ?? '').trim();
        if (!resultId || !rawIngs) continue;

        // Autoriser nom dans "Item"
        if (!itemsById.has(resultId) && idByName.has(resultId.toLowerCase())) {
          resultId = idByName.get(resultId.toLowerCase());
        }

        const ingredients = parseIngredientList(rawIngs); // ex: "16512x3,303x3"
        addRecipe({ resultId, outputQty: 1, ingredients });
      }
      return;
    }

    throw new Error("recipes.csv: format non reconnu. Attendu soit (result_id, ingredient_id, ingredient_qty [, output_qty]) soit (Item, Ingredients).");
  }

  function loadRecipesFromJSON(jsonText) {
    const data = JSON.parse(stripBOM(jsonText));
    const arr = Array.isArray(data) ? data : data.recipes;
    if (!Array.isArray(arr)) throw new Error('recipes.json invalide (attendu: array ou { recipes: [...] })');
    for (const r of arr) addRecipe(r);
  }

  // ===============================
  // Agrégation
  // ===============================
  /**
   * Agrège les ressources de base nécessaires pour une liste de crafts.
   * @param {Array<{id: string|number, qty: number}>} crafts
   * @param {{recursive?: boolean}} options
   * @returns {Map<string, number>} Map(id -> totalQty)
   */
  function aggregateResources(crafts, { recursive = false } = {}) {
    const totals = new Map();
    const visiting = new Set(); // anti-cycle

    const addTotal = (id, qty) => totals.set(id, (totals.get(id) || 0) + qty);

    const expand = (id, qtyNeeded) => {
      const rid = String(id);
      const rec = recipes.get(rid);

      // Pas de recette → c’est une ressource de base
      if (!rec || rec.ingredients.length === 0) { addTotal(rid, qtyNeeded); return; }

      // Boucle potentielle : compter en brut
      if (visiting.has(rid)) { addTotal(rid, qtyNeeded); return; }
      visiting.add(rid);

      const batches = Math.ceil(qtyNeeded / (rec.outputQty || 1));
      for (const ing of rec.ingredients) {
        const need = (Number(ing.qty) || 0) * batches;
        if (need <= 0) continue;
        if (recursive) expand(ing.id, need);
        else addTotal(String(ing.id), need);
      }
      visiting.delete(rid);
    };

    for (const c of crafts) {
      const id = String(c.id);
      const qty = Number(c.qty) || 0;
      if (qty > 0) expand(id, qty);
    }
    return totals;
  }

  // ===============================
  // Utilitaires CSV / entêtes
  // ===============================
  function stripBOM(txt) {
    if (!txt) return '';
    return txt.charCodeAt(0) === 0xFEFF ? txt.slice(1) : txt;
  }

  function detectDelimiter(firstLine) {
    const c = (ch) => (firstLine.match(new RegExp(`\\${ch}`, 'g')) || []).length;
    const counts = { ',': c(','), ';': c(';'), '\t': c('\t') };
    let best = ',', max = -1;
    for (const [k, v] of Object.entries(counts)) if (v > max) { max = v; best = k; }
    return best;
  }

  /**
   * Parseur CSV tolérant (quotes, CRLF, BOM, détection delim).
   * Retourne Array<Array<string>>
   */
  function parseCSV(text) {
    const t = stripBOM(String(text ?? ''));
    if (!t) return [];

    // Détecte séparateur sur 1ʳᵉ ligne non vide
    const firstNL = t.indexOf('\n');
    const firstLine = (firstNL === -1 ? t : t.slice(0, firstNL)).trim();
    const delim = detectDelimiter(firstLine || ',');

    const rows = [];
    let row = [];
    let cur = '';
    let inQuotes = false;

    for (let i = 0; i < t.length; i++) {
      const ch = t[i];

      if (ch === '"') {
        if (inQuotes && t[i + 1] === '"') { cur += '"'; i++; }
        else { inQuotes = !inQuotes; }
        continue;
      }

      if (ch === '\n' || ch === '\r') {
        if (!inQuotes) {
          row.push(cur);
          if (row.length) rows.push(row);
          row = []; cur = '';
          if (ch === '\r' && t[i + 1] === '\n') i++; // CRLF
        } else {
          cur += ch;
        }
        continue;
      }

      if (ch === delim && !inQuotes) {
        row.push(cur);
        cur = '';
        continue;
      }

      cur += ch;
    }

    if (cur.length || row.length) {
      row.push(cur);
      rows.push(row);
    }

    // Filtrer les lignes vides
    return rows.filter(r => r.some(v => String(v).trim() !== ''));
  }

  function normHeader(h) { return removeDiacritics(String(h ?? '').trim().toLowerCase()); }

  function removeDiacritics(s) {
    try { return s.normalize('NFD').replace(/\p{Diacritic}/gu, ''); }
    catch { return s; } // fallback environments
  }

  function findHeader(headers, aliases) {
    const normAliases = aliases.map(a => removeDiacritics(String(a).toLowerCase()));
    for (let i = 0; i < headers.length; i++) if (normAliases.includes(headers[i])) return i;
    return -1;
  }

  // ===============================
  // Parsing liste d’ingrédients format B
  // ===============================
  /**
   * Parse "16512x3,303x3" ou "16512×3; 303 x 3" …
   * Retourne [{id:'16512', qty:3}, ...]
   */
  function parseIngredientList(text) {
    const s = String(text ?? '').trim();
    if (!s) return [];

    // Autoriser ; , | comme séparateurs
    const parts = s.split(/[;,|]/g).map(p => p.trim()).filter(Boolean);
    const out = [];

    for (const part of parts) {
      // support "IDxQTY", "ID×QTY", "ID x QTY" (x ASCII ou × unicode)
      const m = part.match(/^(\S+)\s*[x×]\s*(\d+)$/i);
      if (!m) continue;

      let id = String(m[1]).trim();
      const qty = Number(m[2]) || 0;

      // Autoriser nom en guise d'id dans la liste d’ingrédients
      if (!itemsById.has(id) && idByName.has(id.toLowerCase())) {
        id = idByName.get(id.toLowerCase());
      }
      out.push({ id, qty });
    }

    return out.filter(x => x.id && x.qty > 0);
  }

  // ===============================
  // Export public
  // ===============================
  return {
    reset,
    addItem,
    addRecipe,
    getItemName,
    findIdByName,
    loadItemsFromCSV,
    loadItemsFromJSON,
    loadRecipesFromCSV,
    loadRecipesFromJSON,
    aggregateResources,
    _debug: { itemsById, recipes }
  };
})();
