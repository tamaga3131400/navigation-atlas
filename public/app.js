// Navigation Atlas – Frontend (Vanilla JS + Leaflet). Kein Build-Schritt nötig.
const L = window.L;

const CAT_COLOR = {
  mosque: '#16a34a', speedcam_fixed: '#dc2626', speedcam_mobile: '#ea580c',
  redlight: '#9333ea', tomb: '#0891b2', border_crossing: '#2563eb', other: '#6b7280',
};
const CAT_LABEL = {
  mosque: 'Moschee', speedcam_fixed: 'Blitzer (fix)', speedcam_mobile: 'Blitzer (mobil)',
  redlight: 'Rotlichtblitzer', tomb: 'Grab / Evliya', border_crossing: 'Grenzübergang', other: 'Sonstige',
};

const state = {
  stats: null,
  filters: { q: '', category: '', country: '', source: '', deleted: 0 },
  sort: 'name', dir: 'asc', page: 1, pageSize: 200,
  view: 'list',
  selectedId: null,
  total: 0,
  map: null, mapLayer: null, mapReady: false, mapCapWarned: false,
};

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, opts) {
  const res = await fetch(path, opts);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); msg = j.error || msg; } catch {}
    throw new Error(msg);
  }
  const ct = res.headers.get('content-type') || '';
  return ct.includes('json') ? res.json() : res.text();
}

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  $('#toast').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function filterParams() {
  const f = state.filters;
  const p = new URLSearchParams();
  if (f.q) p.set('q', f.q);
  if (f.category) p.set('category', f.category);
  if (f.country) p.set('country', f.country);
  if (f.source) p.set('source', f.source);
  if (f.deleted) p.set('deleted', '1');
  return p;
}

// ---- Stats / Sidebar -------------------------------------------------------
async function loadStats() {
  state.stats = await api('/api/stats');
  const s = state.stats;
  $('#statLine').textContent = `${s.total.toLocaleString('de')} POIs · ${s.deleted} gelöscht · ${s.nearDups} Near-Duplikate`;
  $('#attribution').textContent = s.attribution || '';
  $('#dupBadge').textContent = s.nearDups ? s.nearDups : '';
  $('#dupBadge').style.display = s.nearDups ? '' : 'none';
  renderFilters();
}

function renderFilters() {
  const s = state.stats;
  const catCounts = Object.fromEntries(s.byCategory.map((r) => [r.category, r.c]));
  const catUl = $('#catFilters');
  catUl.innerHTML = '';
  const allLi = document.createElement('li');
  allLi.className = state.filters.category ? '' : 'active';
  allLi.innerHTML = `<span class="dot" style="background:#999"></span> Alle <span class="cnt">${s.total.toLocaleString('de')}</span>`;
  allLi.onclick = () => { state.filters.category = ''; state.page = 1; refresh(); };
  catUl.appendChild(allLi);
  for (const c of s.categories) {
    const li = document.createElement('li');
    li.className = state.filters.category === c.id ? 'active' : '';
    li.innerHTML = `<span class="dot" style="background:${CAT_COLOR[c.id]}"></span> ${esc(c.label)} <span class="cnt">${(catCounts[c.id] || 0).toLocaleString('de')}</span>`;
    li.onclick = () => { state.filters.category = state.filters.category === c.id ? '' : c.id; state.page = 1; refresh(); };
    catUl.appendChild(li);
  }
  const coUl = $('#countryFilters');
  coUl.innerHTML = '';
  for (const r of s.byCountry) {
    const li = document.createElement('li');
    const code = r.country === '?' ? '' : r.country;
    li.className = state.filters.country === code && code ? 'active' : (state.filters.country === '?' && r.country === '?' ? 'active' : '');
    li.innerHTML = `${esc(r.country === '?' ? 'Ohne Land' : r.country)} <span class="cnt">${r.c.toLocaleString('de')}</span>`;
    li.onclick = () => { state.filters.country = state.filters.country === r.country ? '' : r.country; state.page = 1; refresh(); };
    coUl.appendChild(li);
  }
}

async function loadSourceFilter() {
  const { items } = await api('/api/sources?status=imported');
  const sel = $('#sourceFilter');
  sel.innerHTML = '<option value="">Alle Quellen</option>';
  for (const s of items) {
    const o = document.createElement('option');
    o.value = s.id;
    o.textContent = `${s.path} (${s.record_count})`;
    sel.appendChild(o);
  }
}

// ---- Liste -----------------------------------------------------------------
async function loadList() {
  const p = filterParams();
  p.set('sort', state.sort); p.set('dir', state.dir);
  p.set('page', state.page); p.set('pageSize', state.pageSize);
  const { total, items } = await api('/api/pois?' + p.toString());
  state.total = total;
  $('#resultCount').textContent = `${total.toLocaleString('de')} Einträge`;
  const body = $('#poiBody');
  body.innerHTML = '';
  for (const r of items) {
    const tr = document.createElement('tr');
    tr.className = (r.id === state.selectedId ? 'selected ' : '') + (r.deleted ? 'deleted' : '');
    tr.dataset.id = r.id;
    tr.innerHTML = `
      <td class="name" title="${esc(r.name)}">${esc(r.name)}</td>
      <td><span class="pill" style="background:${CAT_COLOR[r.category]}22;color:${CAT_COLOR[r.category]}">${esc(CAT_LABEL[r.category] || r.category)}</span></td>
      <td>${esc(r.country || '–')}</td>
      <td class="coord">${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}</td>
      <td>${r.source_count}</td>
      <td class="coord">${(r.updated_at || '').slice(0, 10)}</td>`;
    tr.onclick = () => selectPoi(r.id);
    body.appendChild(tr);
  }
  const pages = Math.max(1, Math.ceil(total / state.pageSize));
  $('#pageInfo').textContent = `Seite ${state.page} / ${pages}`;
  $('#prevPage').disabled = state.page <= 1;
  $('#nextPage').disabled = state.page >= pages;
}

// ---- Karte -----------------------------------------------------------------
function ensureMap() {
  if (state.mapReady) { state.map.invalidateSize(); return; }
  state.map = L.map('map', { preferCanvas: true, worldCopyJump: true }).setView([50, 10], 4);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap-Mitwirkende',
  }).addTo(state.map);
  state.mapLayer = L.layerGroup().addTo(state.map);
  state.map.on('moveend', loadMapPoints);
  state.mapReady = true;
  setTimeout(() => { state.map.invalidateSize(); loadMapPoints(); }, 60);
}

async function loadMapPoints() {
  if (!state.mapReady || state.view === 'list') return;
  const b = state.map.getBounds();
  const p = filterParams();
  p.set('bbox', [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].join(','));
  p.set('mini', '1'); p.set('pageSize', '8000');
  const { items, total } = await api('/api/pois?' + p.toString());
  state.mapLayer.clearLayers();
  const renderer = L.canvas({ padding: 0.3 });
  for (const r of items) {
    const m = L.circleMarker([r.lat, r.lon], {
      radius: 5, color: '#fff', weight: 1, fillColor: CAT_COLOR[r.category] || '#666', fillOpacity: 0.85, renderer,
    });
    m.bindTooltip(`${esc(r.name)}<br><small>${esc(CAT_LABEL[r.category] || r.category)} · ${esc(r.country || '?')}</small>`);
    m.on('click', () => selectPoi(r.id));
    state.mapLayer.addLayer(m);
  }
  if (total > items.length && !state.mapCapWarned) {
    state.mapCapWarned = true;
    toast(`Karte zeigt ${items.length} von ${total} Punkten im Ausschnitt (zoomen für mehr)`, 'warn');
  }
}

function setView(v) {
  state.view = v;
  $('#content').className = 'view-' + v;
  for (const btn of $('#viewToggle').children) btn.classList.toggle('active', btn.dataset.view === v);
  if (v !== 'list') { ensureMap(); setTimeout(loadMapPoints, 80); }
}

// ---- Detail ----------------------------------------------------------------
async function selectPoi(id) {
  state.selectedId = id;
  for (const tr of $('#poiBody').children) tr.classList.toggle('selected', Number(tr.dataset.id) === id);
  const data = await api('/api/poi/' + id);
  renderDetail(data);
  if (state.mapReady && state.view !== 'list') {
    state.map.panTo([data.poi.lat, data.poi.lon]);
  }
}

function renderDetail({ poi, provenance, near }) {
  $('#detailEmpty').hidden = true;
  const c = $('#detailContent');
  c.hidden = false;
  const tags = poi.tags ? JSON.parse(poi.tags) : {};
  const tagStr = Object.entries(tags).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join('<br>');
  c.innerHTML = `
    <div class="detail-title">${esc(poi.display_name)}</div>
    <div class="detail-sub"><span class="pill" style="background:${CAT_COLOR[poi.category]}22;color:${CAT_COLOR[poi.category]}">${esc(CAT_LABEL[poi.category] || poi.category)}</span> ${esc(poi.country || 'Ohne Land')} ${poi.deleted ? '· <b style="color:var(--danger)">gelöscht</b>' : ''}</div>
    <div class="kv">
      <span class="k">Breite</span><span>${poi.lat.toFixed(6)}</span>
      <span class="k">Länge</span><span>${poi.lon.toFixed(6)}</span>
      <span class="k">Name</span><span>${esc(poi.name || '–')}</span>
      <span class="k">Beschreibung</span><span>${esc(poi.description || '–')}</span>
      <span class="k">Aktualisiert</span><span>${esc((poi.updated_at || '').replace('T', ' ').slice(0, 19))}</span>
      ${tagStr ? `<span class="k">Tags</span><span>${tagStr}</span>` : ''}
    </div>
    <div class="detail-actions">
      <button id="dShowMap">🗺 Auf Karte</button>
      <button id="dEdit">✎ Bearbeiten</button>
      ${poi.deleted ? '<button id="dRestore">↺ Wiederherstellen</button>' : '<button id="dDelete" style="color:var(--danger)">🗑 Löschen</button>'}
    </div>
    <div id="editBox"></div>
    <div class="section-title">Herkunft (${provenance.length} Quelldateien)</div>
    <div id="provList">${provenance.map((p) => `<div class="prov"><span class="pf">${esc(p.source_format || '')}</span> ${esc(p.source_path)}${p.raw_name ? `<br>Name: ${esc(p.raw_name)}` : ''}${p.note ? `<br><i>${esc(p.note)}</i>` : ''}</div>`).join('')}</div>
    ${near.length ? `<div class="section-title">Mögliche Duplikate (${near.length})</div><div id="nearList">${near.map((n) => `<div class="prov">${esc(n.other_name || n.other_desc || 'POI')} · ${n.distance_m} m<br><button data-merge="${n.other_id}">Mit diesem zusammenführen</button></div>`).join('')}</div>` : ''}
  `;
  $('#dShowMap').onclick = () => { setView(state.view === 'list' ? 'split' : state.view); ensureMap(); state.map.setView([poi.lat, poi.lon], 15); };
  $('#dEdit').onclick = () => renderEditForm(poi);
  if (poi.deleted) $('#dRestore').onclick = async () => { await api(`/api/poi/${poi.id}/restore`, { method: 'POST' }); toast('Wiederhergestellt', 'ok'); await refresh(); selectPoi(poi.id); };
  else $('#dDelete').onclick = async () => { if (!confirm('Diesen POI löschen (wiederherstellbar)?')) return; await api('/api/poi/' + poi.id, { method: 'DELETE' }); toast('Gelöscht', 'ok'); await refresh(); $('#detailContent').hidden = true; $('#detailEmpty').hidden = false; };
  for (const btn of c.querySelectorAll('[data-merge]')) {
    btn.onclick = async () => { await api('/api/merge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keepId: poi.id, dropId: Number(btn.dataset.merge) }) }); toast('Zusammengeführt', 'ok'); await refresh(); selectPoi(poi.id); };
  }
}

function renderEditForm(poi) {
  const box = $('#editBox');
  box.innerHTML = `
    <div class="edit-form">
      <label>Name</label><input id="eName" value="${esc(poi.name || '')}">
      <label>Beschreibung</label><textarea id="eDesc" rows="2">${esc(poi.description || '')}</textarea>
      <label>Kategorie</label><select id="eCat">${state.stats.categories.map((c) => `<option value="${c.id}" ${c.id === poi.category ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select>
      <label>Land (ISO-2)</label><input id="eCountry" value="${esc(poi.country || '')}" maxlength="2">
      <label>Breite / Länge</label><div style="display:flex;gap:6px"><input id="eLat" value="${poi.lat}"><input id="eLon" value="${poi.lon}"></div>
      <div class="detail-actions"><button id="eSave" class="primary">Speichern</button><button id="eCancel">Abbrechen</button></div>
    </div>`;
  $('#eCancel').onclick = () => { box.innerHTML = ''; };
  $('#eSave').onclick = async () => {
    const body = { name: $('#eName').value, description: $('#eDesc').value, category: $('#eCat').value, country: $('#eCountry').value, lat: Number($('#eLat').value), lon: Number($('#eLon').value) };
    try { await api('/api/poi/' + poi.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); toast('Gespeichert', 'ok'); box.innerHTML = ''; await refresh(); selectPoi(poi.id); }
    catch (e) { toast('Fehler: ' + e.message, 'err'); }
  };
}

// ---- Refresh ---------------------------------------------------------------
async function refresh() {
  await loadStats();
  await loadList();
  if (state.view !== 'list') loadMapPoints();
}

// ---- Modals ----------------------------------------------------------------
function openModal(title, bodyHtml, footerHtml = '') {
  const root = $('#modalRoot');
  root.innerHTML = `<div class="modal-overlay"><div class="modal">
    <header><h2>${esc(title)}</h2><button class="close">×</button></header>
    <div class="body">${bodyHtml}</div>
    ${footerHtml ? `<footer>${footerHtml}</footer>` : ''}
  </div></div>`;
  const close = () => { root.innerHTML = ''; };
  root.querySelector('.close').onclick = close;
  root.querySelector('.modal-overlay').onclick = (e) => { if (e.target.classList.contains('modal-overlay')) close(); };
  return { close, el: root.querySelector('.modal') };
}

function importModal() {
  const { close, el } = openModal('Daten importieren', `
    <div class="field"><div class="dropzone" id="dz">Datei hierher ziehen oder klicken zum Auswählen<br><small>CSV, GeoJSON, KML, GPX-Import via CSV, ASC, TXT, Sygic UPI, TomTom OV2 (plain)</small></div>
    <input type="file" id="fileInput" hidden></div>
    <div class="field"><label>Kategorie (optional – sonst automatische Erkennung)</label>
      <select id="impCat"><option value="">Automatisch</option>${state.stats.categories.map((c) => `<option value="${c.id}">${esc(c.label)}</option>`).join('')}</select></div>
    <div class="field"><label>Land (ISO-2, optional)</label><input type="text" id="impCountry" maxlength="2" placeholder="z. B. DE"></div>
    <div id="impResult"></div>`);
  const dz = el.querySelector('#dz'), fi = el.querySelector('#fileInput');
  dz.onclick = () => fi.click();
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('drag'); };
  dz.ondragleave = () => dz.classList.remove('drag');
  dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('drag'); if (e.dataTransfer.files[0]) doImport(e.dataTransfer.files[0]); };
  fi.onchange = () => { if (fi.files[0]) doImport(fi.files[0]); };
  async function doImport(file) {
    const cat = el.querySelector('#impCat').value, co = el.querySelector('#impCountry').value;
    const p = new URLSearchParams({ filename: file.name });
    if (cat) p.set('category', cat); if (co) p.set('country', co);
    el.querySelector('#impResult').innerHTML = '<p class="muted">Importiere …</p>';
    try {
      const buf = await file.arrayBuffer();
      const r = await api('/api/import?' + p.toString(), { method: 'POST', body: buf });
      el.querySelector('#impResult').innerHTML = `<p class="ok">✔ ${r.parsed} Punkte gelesen (${r.format}), ${r.created} neu, ${r.merged} zusammengeführt.</p>${r.warnings.length ? '<p class="muted">' + r.warnings.map(esc).join('<br>') + '</p>' : ''}`;
      toast(`Import: ${r.created} neu, ${r.merged} merged`, 'ok');
      await refresh(); await loadSourceFilter();
    } catch (e) { el.querySelector('#impResult').innerHTML = `<p style="color:var(--danger)">Fehler: ${esc(e.message)}</p>`; }
  }
}

function exportModal() {
  const fmts = state.stats.exportFormats;
  const { close, el } = openModal('Exportieren', `
    <div class="field"><label>Format</label><select id="expFmt">${fmts.map((f) => `<option value="${f.id}">${esc(f.label)}</option>`).join('')}</select></div>
    <div class="field"><label>Umfang</label>
      <select id="expScope"><option value="filter">Aktuelle Filterauswahl (${state.total.toLocaleString('de')})</option><option value="all">Alle POIs (${state.stats.total.toLocaleString('de')})</option></select></div>
    <div class="field"><label class="chk"><input type="checkbox" id="expExcel" checked /> Excel-Format (Semikolon + BOM, deutsches Gebietsschema)</label></div>
    <p class="muted">Der Download startet im Browser. Bei „Aktuelle Filterauswahl" werden Suche, Kategorie, Land und Quelle berücksichtigt.
    Das Excel-Format gilt für CSV; ohne Haken wird Standard-Komma-CSV (UTF-8 mit BOM) ausgegeben.</p>`,
    `<button id="expGo" class="primary">⬇ Download</button>`);
  el.querySelector('#expGo').onclick = () => {
    const fmt = el.querySelector('#expFmt').value;
    const scope = el.querySelector('#expScope').value;
    const p = scope === 'filter' ? filterParams() : new URLSearchParams();
    p.set('format', fmt);
    if (el.querySelector('#expExcel').checked) p.set('excel', '1');
    window.location = '/api/export?' + p.toString();
    close(); toast('Export gestartet', 'ok');
  };
}

function osmModal() {
  const s = state.stats;
  const { close, el } = openModal('OSM-Refresh (OpenStreetMap / Overpass)', `
    <p class="muted">Holt aktuelle POIs aus OpenStreetMap (ODbL). Länder und Kategorien wählen. Hinweis: Öffentliche Overpass-Server sind oft überlastet oder sperren IPs – bei Fehlern unten einen eigenen Endpoint eintragen oder später erneut versuchen.</p>
    <div class="field"><label>Länder</label><div class="chips" id="osmCountries">${s.defaultCountries.map((c) => `<span class="chip ${['DE', 'TR'].includes(c) ? 'on' : ''}" data-c="${c}">${c}</span>`).join('')}</div></div>
    <div class="field"><label>Kategorien</label><div class="chips" id="osmCats">${s.osmCategories.map((c) => `<span class="chip ${['mosque', 'speedcam'].includes(c.id) ? 'on' : ''}" data-cat="${c.id}">${esc(c.label)}</span>`).join('')}</div></div>
    <div class="field"><label>Eigener Overpass-Endpoint (optional)</label><input type="url" id="osmEndpoint" placeholder="${esc(s.endpoints[0])}" value="${esc(s.customEndpoint || '')}"></div>
    <div class="field"><button id="osmSaveEp" class="link">Endpoint speichern</button></div>
    <div class="log" id="osmLog" hidden></div>
    <div id="osmSummary"></div>`,
    `<button id="osmStart" class="primary">🌐 Refresh starten</button>`);
  for (const chip of el.querySelectorAll('#osmCountries .chip')) chip.onclick = () => chip.classList.toggle('on');
  for (const chip of el.querySelectorAll('#osmCats .chip')) chip.onclick = () => chip.classList.toggle('on');
  el.querySelector('#osmSaveEp').onclick = async () => { await api('/api/osm/endpoint', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: el.querySelector('#osmEndpoint').value }) }); toast('Endpoint gespeichert', 'ok'); };
  el.querySelector('#osmStart').onclick = async () => {
    const countries = [...el.querySelectorAll('#osmCountries .chip.on')].map((c) => c.dataset.c);
    const categories = [...el.querySelectorAll('#osmCats .chip.on')].map((c) => c.dataset.cat);
    const ep = el.querySelector('#osmEndpoint').value.trim();
    if (!countries.length || !categories.length) { toast('Bitte Länder und Kategorien wählen', 'warn'); return; }
    const log = el.querySelector('#osmLog'); log.hidden = false; log.textContent = 'Starte …\n';
    el.querySelector('#osmStart').disabled = true;
    try {
      const { jobId } = await api('/api/osm/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ countries, categories, endpoints: ep ? [ep] : undefined }) });
      const poll = async () => {
        const job = await api('/api/osm/job/' + jobId);
        log.textContent = job.logs.join('\n'); log.scrollTop = log.scrollHeight;
        if (job.status === 'running') { setTimeout(poll, 1500); return; }
        el.querySelector('#osmStart').disabled = false;
        const sm = job.summary;
        el.querySelector('#osmSummary').innerHTML = sm ? `<p class="${sm.status === 'failed' ? '' : 'ok'}" style="color:${sm.status === 'failed' ? 'var(--danger)' : 'var(--ok)'}">Status: ${sm.status} · ${sm.fetched} Punkte geholt · ${sm.created} neu · ${sm.merged} merged · Endpoint: ${esc(sm.endpoint || '–')}</p>${sm.errors.length ? '<p class="muted" style="font-size:12px">' + sm.errors.map(esc).join('<br>') + '</p>' : ''}` : '';
        if (sm && sm.status !== 'failed') { toast(`OSM: ${sm.created} neue POIs`, 'ok'); await refresh(); }
        else toast('OSM-Refresh fehlgeschlagen – siehe Log', 'err');
      };
      poll();
    } catch (e) { log.textContent += 'Fehler: ' + e.message; el.querySelector('#osmStart').disabled = false; }
  };
}

async function dupsModal() {
  const { close, el } = openModal('Mögliche Duplikate (Near-Duplicates)', `<div id="dupList"><p class="muted">Lade …</p></div>`,
    `<button id="dupMergeAll" class="primary">⧉ Alle zusammenführen</button>`);
  el.querySelector('#dupMergeAll').onclick = async () => {
    if (!confirm('Alle offenen Duplikat-Vorschläge zusammenführen? (Soft-Delete, wiederherstellbar; Provenienz bleibt erhalten)')) return;
    try {
      const r = await api('/api/near-dups/merge-all', { method: 'POST' });
      toast(`${r.dropped} POIs zusammengeführt, ${r.remaining} offen`, 'ok');
      await refresh(); load();
    } catch (e) { toast('Fehler: ' + e.message, 'err'); }
  };
  async function load() {
    const { total, items } = await api('/api/near-dups?pageSize=100');
    const box = el.querySelector('#dupList');
    if (!items.length) { box.innerHTML = '<p class="ok">Keine offenen Duplikat-Vorschläge. 🎉</p>'; return; }
    box.innerHTML = `<p class="muted">${total} Vorschläge (gleiche Kategorie, ≤ 25 m Abstand). Zusammenführen behält den ersten Eintrag.</p>` +
      items.map((d) => `<div class="prov" style="display:flex;gap:10px;align-items:center">
        <div style="flex:1"><b>${esc(d.a_name || d.a_desc || 'POI A')}</b> <small>(${d.a_lat.toFixed(5)}, ${d.a_lon.toFixed(5)})</small><br>
        <b>${esc(d.b_name || d.b_desc || 'POI B')}</b> <small>(${d.b_lat.toFixed(5)}, ${d.b_lon.toFixed(5)})</small> · ${d.distance_m} m</div>
        <button data-merge="${d.id}">Merge</button><button data-dismiss="${d.id}">Verwerfen</button></div>`).join('');
    for (const b of box.querySelectorAll('[data-merge]')) b.onclick = async () => { await api(`/api/near-dups/${b.dataset.merge}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'merge' }) }); toast('Zusammengeführt', 'ok'); load(); loadStats(); };
    for (const b of box.querySelectorAll('[data-dismiss]')) b.onclick = async () => { await api(`/api/near-dups/${b.dataset.dismiss}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'dismiss' }) }); load(); loadStats(); };
  }
  load();
}

async function sourcesModal() {
  const { close, el } = openModal('Quellen katalog (Bestandsaufnahme)', `
    <div class="field" style="display:flex;gap:8px">
      <select id="srcStatus"><option value="">Alle Status</option></select>
      <input type="search" id="srcSearch" placeholder="Pfad suchen …" style="flex:1">
    </div>
    <div id="srcList"><p class="muted">Lade …</p></div>`);
  const statuses = [...new Set(state.stats.sources.map((s) => s.status))];
  const sel = el.querySelector('#srcStatus');
  for (const s of statuses) { const o = document.createElement('option'); o.value = s; o.textContent = `${s} (${state.stats.sources.find((x) => x.status === s).c})`; sel.appendChild(o); }
  async function load() {
    const p = new URLSearchParams();
    if (sel.value) p.set('status', sel.value);
    const q = el.querySelector('#srcSearch').value; if (q) p.set('q', q);
    const { items } = await api('/api/sources?' + p.toString());
    el.querySelector('#srcList').innerHTML = `<p class="muted">${items.length} Dateien</p><table class="mini"><thead><tr><th>Pfad</th><th>Format</th><th>Status</th><th>Punkte</th><th>Notiz</th></tr></thead><tbody>${items.map((s) => `<tr><td style="word-break:break-all">${esc(s.path)}</td><td>${esc(s.format || '')}</td><td><span class="status-pill status-${esc(s.status)}">${esc(s.status)}</span></td><td>${s.record_count || ''}</td><td class="muted" style="font-size:12px">${esc(s.note || '')}</td></tr>`).join('')}</tbody></table>`;
  }
  sel.onchange = load;
  el.querySelector('#srcSearch').oninput = () => { clearTimeout(window.__srcT); window.__srcT = setTimeout(load, 250); };
  load();
}

// ---- Events / Init ---------------------------------------------------------
function bindEvents() {
  let searchT;
  $('#search').oninput = (e) => { clearTimeout(searchT); searchT = setTimeout(() => { state.filters.q = e.target.value; state.page = 1; refresh(); }, 280); };
  for (const btn of $('#viewToggle').children) btn.onclick = () => setView(btn.dataset.view);
  $('#sortSelect').onchange = (e) => { state.sort = e.target.value; state.page = 1; loadList(); };
  $('#sortDir').onclick = () => { state.dir = state.dir === 'asc' ? 'desc' : 'asc'; $('#sortDir').textContent = state.dir === 'asc' ? '▲' : '▼'; loadList(); };
  for (const th of document.querySelectorAll('#poiTable th[data-sort]')) th.onclick = () => { state.sort = th.dataset.sort; state.dir = 'asc'; $('#sortSelect').value = state.sort; loadList(); };
  $('#prevPage').onclick = () => { if (state.page > 1) { state.page--; loadList(); } };
  $('#nextPage').onclick = () => { state.page++; loadList(); };
  $('#sourceFilter').onchange = (e) => { state.filters.source = e.target.value; state.page = 1; refresh(); };
  $('#showDeleted').onchange = (e) => { state.filters.deleted = e.target.checked ? 1 : 0; state.page = 1; refresh(); };
  $('#btnResetFilters').onclick = () => { state.filters = { q: '', category: '', country: '', source: '', deleted: 0 }; state.page = 1; $('#search').value = ''; $('#sourceFilter').value = ''; $('#showDeleted').checked = false; refresh(); };
  $('#btnAssignCountries').onclick = async () => {
    if (!confirm('POIs ohne Land per Koordinaten einem Land zuordnen? (offline, bestehende Länder bleiben unverändert)')) return;
    try {
      const r = await api('/api/assign-countries', { method: 'POST' });
      toast(`${r.assigned} POIs einem Land zugeordnet, ${r.unmatched} ohne Treffer`, 'ok');
      await refresh();
    } catch (e) { toast('Fehler: ' + e.message, 'err'); }
  };
  $('#btnImport').onclick = importModal;
  $('#btnExport').onclick = exportModal;
  $('#btnOsm').onclick = osmModal;
  $('#btnDups').onclick = dupsModal;
  $('#btnSources').onclick = sourcesModal;
}

async function init() {
  bindEvents();
  await loadStats();
  await loadSourceFilter();
  await loadList();
}
init().catch((e) => toast('Init-Fehler: ' + e.message, 'err'));
