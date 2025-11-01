// renderer.js — overlay Dofus (suggestions, 2 modes "j'ai tout", autosave, CSV packagés, auto-update banner)
const be = window.backend;

const els = {
  // Titre / actions
  btnHide: document.getElementById('btn-hide'),
  btnExit: document.getElementById('btn-exit'),

  // Update
  updateBar: document.getElementById('updateBar'),
  upText: document.getElementById('upText'),
  upCheck: document.getElementById('upCheck'),
  upDownload: document.getElementById('upDownload'),
  upInstall: document.getElementById('upInstall'),
  upProgress: document.getElementById('upProgress'),

  // Compteurs / diag
  itemsCount: document.getElementById('itemsCount'),
  recipesCount: document.getElementById('recipesCount'),
  diag: document.getElementById('diag'),

  // Ajout de craft
  search: document.getElementById('search'),
  qty: document.getElementById('qty'),
  btnAdd: document.getElementById('btn-add'),
  suggestions: document.getElementById('suggestions'),
  recursive: document.getElementById('recursive'),

  // Tables
  craftsTable: document.getElementById('craftsTable')?.querySelector('tbody'),
  totalsTable: document.getElementById('totalsTable')?.querySelector('tbody'),

  // Actions sélection / listes
  btnClear: document.getElementById('btn-clear'),
  listName: document.getElementById('listName'),
  btnSave: document.getElementById('btn-save'),
  btnExport: document.getElementById('btn-export'),
  savedLists: document.getElementById('savedLists'),
  btnLoad: document.getElementById('btn-load'),
  btnDelete: document.getElementById('btn-delete'),
  storagePath: document.getElementById('storagePath'),

  // Modes & batch check
  checkMode: document.getElementById('checkMode'),
  totalsCheckAll: document.getElementById('totals-check-all'),
  totalsUncheckAll: document.getElementById('totals-uncheck-all'),
};

let crafts = [];        // [{ id, name, qty }]
let allItems = [];      // [{ id, name }] pour l'autocomplétion
let haveSet = new Set(); // IDs “j’ai tout”
let checkMode = localStorage.getItem('checkMode') || 'strike'; // 'strike' | 'remove'
if (els.checkMode) els.checkMode.value = checkMode;

// ---------------------- Toast & focus helpers ----------------------
function toast(msg, ms = 1600) {
  const t = document.createElement('div');
  t.textContent = msg;
  t.style.position = 'fixed';
  t.style.right = '14px';
  t.style.bottom = '14px';
  t.style.maxWidth = '60ch';
  t.style.padding = '10px 12px';
  t.style.background = 'rgba(20,22,26,.92)';
  t.style.border = '1px solid rgba(255,255,255,.12)';
  t.style.borderRadius = '10px';
  t.style.color = '#e7eef9';
  t.style.fontSize = '13px';
  t.style.boxShadow = '0 8px 30px rgba(0,0,0,.45)';
  t.style.zIndex = 9999;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
function refocusSearch() {
  setTimeout(() => { window.focus(); els.search?.focus(); }, 0);
}

// ---------------------- Helpers ----------------------
function setCounts() {
  if (els.itemsCount)  els.itemsCount.textContent  = `${RecipeEngine._debug.itemsById.size} items`;
  if (els.recipesCount) els.recipesCount.textContent = `${RecipeEngine._debug.recipes.size} recettes`;
  if (els.diag) {
    const sample = Array.from(RecipeEngine._debug.itemsById.values()).slice(0, 3).map(x => x.name).join(' • ');
    els.diag.textContent = `Chargé: ${RecipeEngine._debug.itemsById.size} items, ${RecipeEngine._debug.recipes.size} recettes. Exemples: ${sample || '—'}`;
  }
}

// ---------------------- UI Sélection ----------------------
function renderCrafts() {
  if (!els.craftsTable) return;
  els.craftsTable.innerHTML = '';
  for (let i = 0; i < crafts.length; i++) {
    const c = crafts[i];
    const tr = document.createElement('tr');

    const tdName = document.createElement('td');
    tdName.textContent = c.name || RecipeEngine.getItemName(c.id);

    const tdQty = document.createElement('td');
    const input = document.createElement('input');
    input.type = 'number'; input.min = '1'; input.value = c.qty; input.className = 'inline';
    input.addEventListener('change', () => {
      c.qty = Math.max(1, Number(input.value) || 1);
      computeTotals(); autoSaveSessionDebounced(); refocusSearch();
    });
    tdQty.appendChild(input);

    const tdDel = document.createElement('td');
    const btn = document.createElement('button'); btn.textContent = 'Retirer'; btn.className = 'ghost';
    btn.addEventListener('click', () => {
      crafts.splice(i, 1);
      renderCrafts(); computeTotals(); autoSaveSessionDebounced(); refocusSearch();
    });
    tdDel.appendChild(btn);

    tr.appendChild(tdName); tr.appendChild(tdQty); tr.appendChild(tdDel);
    els.craftsTable.appendChild(tr);
  }
}

// ---------------------- Ressources totales (modes) ----------------------
function computeTotals() {
  if (!els.totalsTable) return;
  const totals = RecipeEngine.aggregateResources(crafts, { recursive: els.recursive?.checked });
  const rows = [];

  for (const [id, qty] of totals.entries()) {
    const sid = String(id);
    const checked = haveSet.has(sid);
    if (checkMode === 'remove' && checked) continue;
    rows.push({ id: sid, name: RecipeEngine.getItemName(id), qty, checked });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));

  els.totalsTable.innerHTML = '';
  for (const r of rows) {
    const tr = document.createElement('tr');
    if (checkMode === 'strike' && r.checked) tr.classList.add('done');
    tr.innerHTML = `
      <td>
        <label class="chk">
          <input type="checkbox" data-id="${r.id}" ${r.checked ? 'checked' : ''}/>
          <span>${r.name}</span>
        </label>
      </td>
      <td class="qty">${r.qty}</td>
    `;
    const cb = tr.querySelector('input[type="checkbox"]');
    cb.addEventListener('change', (e) => {
      const id = e.target.dataset.id;
      if (e.target.checked) haveSet.add(id); else haveSet.delete(id);
      if (checkMode === 'remove') computeTotals();
      else { if (e.target.checked) tr.classList.add('done'); else tr.classList.remove('done'); }
      autoSaveSessionDebounced(); refocusSearch();
    });
    els.totalsTable.appendChild(tr);
  }
}

// ---------------------- Suggestions ----------------------
function updateSuggestions() {
  if (!els.suggestions) return;
  const q = (els.search?.value || '').trim().toLowerCase();
  els.suggestions.innerHTML = '';
  if (!q) return;

  const matches = allItems.filter(it => it.name.toLowerCase().includes(q)).slice(0, 12);
  for (const m of matches) {
    const li = document.createElement('li');
    li.textContent = m.name;
    li.addEventListener('click', () => selectSuggestion(m));
    els.suggestions.appendChild(li);
  }
}
function selectSuggestion(item) {
  if (els.search) els.search.value = item.name;
  if (els.suggestions) els.suggestions.innerHTML = '';
  refocusSearch();
}

function addCraftFromSearch() {
  const name = (els.search?.value || '').trim();
  if (!name) return;
  const id = RecipeEngine.findIdByName(name);
  if (!id) { toast('Item introuvable dans les données chargées'); refocusSearch(); return; }

  const qty = Math.max(1, Number(els.qty?.value) || 1);
  const existing = crafts.find(c => c.id === id);
  if (existing) existing.qty += qty; else crafts.push({ id, name, qty });

  if (els.search) els.search.value = '';
  if (els.qty) els.qty.value = 1;
  if (els.suggestions) els.suggestions.innerHTML = '';
  renderCrafts(); computeTotals(); autoSaveSessionDebounced(); refocusSearch();
}

function clearAll() {
  crafts = []; haveSet.clear();
  renderCrafts(); computeTotals(); autoSaveSessionDebounced(); refocusSearch();
}

// ---------------------- Chargement CSV packagés ----------------------
async function autoLoadBundled() {
  const { items, recipes } = await be.autoReadBundled();

  if (!items.text) { if (els.diag) els.diag.textContent = 'Aucun fichier items trouvé (cherchés: items.csv, "items ID.csv").'; }
  else {
    try { RecipeEngine.loadItemsFromCSV(items.text); }
    catch (e) { if (els.diag) els.diag.textContent = 'Erreur items: ' + e.message; }
  }

  if (!recipes.text) { if (els.diag) els.diag.textContent += ' Aucun fichier recettes trouvé (cherchés: recipes.csv, recettes.csv).'; }
  else {
    try { RecipeEngine.loadRecipesFromCSV(recipes.text); }
    catch (e) { if (els.diag) els.diag.textContent += ' Erreur recettes: ' + e.message; }
  }

  allItems = Array.from(RecipeEngine._debug.itemsById.values());
  setCounts();
}

// ---------------------- Listes ----------------------
async function refreshSavedLists() {
  if (!els.savedLists) return;
  const names = await be.getAllLists();
  els.savedLists.innerHTML = '';
  for (const n of names) {
    const opt = document.createElement('option'); opt.value = n; opt.textContent = n; els.savedLists.appendChild(opt);
  }
}

// ---------------------- Autosave session ----------------------
function getSessionPayload() { return { crafts, have: Array.from(haveSet) }; }
let saveTimer = null;
function autoSaveSessionDebounced() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => be.autoSaveSession(getSessionPayload()), 300);
}
async function autoLoadSession() {
  try {
    const data = await be.autoLoadSession();
    if (data && Array.isArray(data.crafts)) {
      crafts = data.crafts.map(x => ({ id: x.id, name: RecipeEngine.getItemName(x.id), qty: x.qty }));
    }
    haveSet = new Set((data?.have || []).map(String));
  } catch {}
  renderCrafts(); computeTotals();
}

// ---------------------- Auto-update UI ----------------------
function showUpdateBar(show) {
  if (!els.updateBar) return;
  if (show) els.updateBar.classList.remove('hidden'); else els.updateBar.classList.add('hidden');
}
function setUpdateState(state) {
  // reset
  els.upDownload.classList.add('hidden');
  els.upInstall.classList.add('hidden');
  els.upProgress.classList.add('hidden');
  switch (state.type) {
    case 'checking':
      showUpdateBar(true);
      els.upText.textContent = 'Recherche de mise à jour…';
      break;
    case 'available':
      showUpdateBar(true);
      els.upText.textContent = 'Mise à jour disponible.';
      els.upDownload.classList.remove('hidden');
      break;
    case 'none':
      showUpdateBar(true);
      els.upText.textContent = 'Aucune mise à jour disponible.';
      break;
    case 'error':
      showUpdateBar(true);
      els.upText.textContent = 'Erreur mise à jour: ' + (state.message || '');
      break;
    case 'downloaded':
      showUpdateBar(true);
      els.upText.textContent = 'Mise à jour téléchargée.';
      els.upInstall.classList.remove('hidden');
      break;
  }
}
function setUpdateProgress(p) {
  els.upProgress.classList.remove('hidden');
  const pct = Math.max(0, Math.min(100, p.percent || 0)).toFixed(0);
  els.upProgress.textContent = `Téléchargement: ${pct}%`;
}

function wireUpdateUI() {
  if (!els.upCheck) return;
  els.upCheck.addEventListener('click', () => be.checkForUpdate());
  els.upDownload.addEventListener('click', () => be.downloadUpdate());
  els.upInstall.addEventListener('click', () => be.installUpdate());
  be.onUpdateStatus((payload) => setUpdateState(payload));
  be.onUpdateProgress((payload) => setUpdateProgress(payload));
  // afficher la barre (dev/packagé) mais discrète
  showUpdateBar(true);
  els.upText.textContent = 'Prêt pour les mises à jour.';
}

// ---------------------- Boot ----------------------
async function init() {
  // Titre
  if (els.btnHide) els.btnHide.addEventListener('click', () => be.hideApp());
  if (els.btnExit) els.btnExit.addEventListener('click', async () => {
    await be.autoSaveSession(getSessionPayload()); await be.quitApp();
  });

  // Données & session
  await autoLoadBundled();
  await autoLoadSession();

  // Ajout craft
  if (els.search) {
    els.search.addEventListener('input', updateSuggestions);
    els.search.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') addCraftFromSearch(); });
  }
  if (els.btnAdd) els.btnAdd.addEventListener('click', addCraftFromSearch);
  if (els.recursive) els.recursive.addEventListener('change', () => { computeTotals(); autoSaveSessionDebounced(); refocusSearch(); });
  if (els.btnClear) els.btnClear.addEventListener('click', clearAll);

  // Mode “coché” (strike/remove)
  if (els.checkMode) {
    els.checkMode.addEventListener('change', () => {
      checkMode = els.checkMode.value === 'remove' ? 'remove' : 'strike';
      localStorage.setItem('checkMode', checkMode);
      computeTotals();
      refocusSearch();
    });
  }

  // Tout cocher / décocher
  if (els.totalsCheckAll) {
    els.totalsCheckAll.addEventListener('click', () => {
      if (!els.totalsTable) return;
      for (const row of els.totalsTable.querySelectorAll('input[type="checkbox"]')) {
        haveSet.add(row.dataset.id);
      }
      computeTotals(); autoSaveSessionDebounced(); refocusSearch();
    });
  }
  if (els.totalsUncheckAll) {
    els.totalsUncheckAll.addEventListener('click', () => {
      haveSet.clear();
      computeTotals(); autoSaveSessionDebounced(); refocusSearch();
    });
  }

  // Listes sauvegardées
  if (els.btnSave) {
    els.btnSave.addEventListener('click', async () => {
      const name = (els.listName?.value || '').trim();
      if (!name) { toast('Nom de liste requis'); refocusSearch(); return; }
      const payload = {
        crafts,
        have: Array.from(haveSet),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await be.saveList(name, payload);
      await refreshSavedLists();
      toast('Liste enregistrée ✔'); refocusSearch();
    });
  }
  if (els.btnExport) {
    els.btnExport.addEventListener('click', async () => {
      const suggested = ((els.listName?.value || '').trim() || 'ma_liste_crafts') + '.json';
      const payload = {
        crafts,
        have: Array.from(haveSet),
        totals: Object.fromEntries(RecipeEngine.aggregateResources(crafts, { recursive: els.recursive?.checked })),
      };
      const p = await be.exportList(suggested, payload);
      if (p) toast('Exporté ✔');
      refocusSearch();
    });
  }
  if (els.btnLoad) {
    els.btnLoad.addEventListener('click', async () => {
      const name = els.savedLists?.value;
      if (!name) { refocusSearch(); return; }
      const data = await be.getList(name);
      if (!data) { toast('Liste introuvable'); refocusSearch(); return; }
      crafts = (data.crafts || []).map(x => ({ id: x.id, name: RecipeEngine.getItemName(x.id), qty: x.qty }));
      haveSet = new Set((data.have || []).map(String));
      renderCrafts(); computeTotals(); autoSaveSessionDebounced();
      toast('Liste chargée ✔'); refocusSearch();
    });
  }
  if (els.btnDelete) {
    els.btnDelete.addEventListener('click', async () => {
      const name = els.savedLists?.value;
      if (!name) { refocusSearch(); return; }
      const ok = confirm(`Supprimer la liste « ${name} » ?`);
      refocusSearch();
      if (!ok) return;
      await be.deleteList(name);
      await refreshSavedLists();
      toast('Liste supprimée ✔'); refocusSearch();
    });
  }

  const userData = await be.getUserDataPath();
  if (els.storagePath) els.storagePath.textContent = `Listes sauvegardées: ${userData}`;
  await refreshSavedLists();

  // Updater
  wireUpdateUI();
}

init();
