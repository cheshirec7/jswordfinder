'use strict';

import {
    ASCII_a,
    MIN_WORD_LEN,
    MAX_WORD_LEN,
    TILE_VALUES,
    sanitizeTray,
    parseTray,
    createIndexLoader,
    searchAllLengths
} from './engine.js';

// ── DOM References ──
const topAppBar = document.getElementById('topAppBar');
const form = document.getElementById('theform');
const trayInput = document.getElementById('tray');
const charCounter = document.getElementById('charCounter');
const btnClear = document.getElementById('btnClear');
const btnSubmit = document.getElementById('btnSubmit');
const btnTheme = document.getElementById('btnTheme');
const iconThemeDark = document.getElementById('iconThemeDark');
const iconThemeLight = document.getElementById('iconThemeLight');
const spinner = document.getElementById('spinner');
const tileRack = document.getElementById('tileRack');
const controlsBar = document.getElementById('controlsBar');
const resultsCount = document.getElementById('resultsCount');
const resultsMeta = document.getElementById('resultsMeta');
const filterInput = document.getElementById('filterInput');
const lengthChips = document.getElementById('lengthChips');
const emptyState = document.getElementById('emptyState');
const resultsArea = document.getElementById('results_area');
const toastEl = document.getElementById('toast');
const brandLink = document.getElementById('brandLink');
const sortButtons = Array.from(document.querySelectorAll('.segmented-btn[data-sort]'));
const exampleButtons = Array.from(document.querySelectorAll('[data-example]'));

// ── App State ──
const PAGE_SIZE_FLAT = 300;
const PAGE_SIZE_GROUP = 150;
const HIGH_SCORE_THRESHOLD = 18;

const state = {
    searchId: 0,
    isSearching: false,
    sortMode: 'score',        // 'score' | 'length' | 'alpha'
    selectedLength: null,     // null = All, or number
    containsFilter: '',
    lastSearch: null,         // { tray, groups, totalFound, totalCompares, elapsedMs }
    pendingTray: null         // tray of the search currently in flight
};

let toastTimer = null;

// ── Web Worker with Main-Thread Fallback ──
let worker = null;
const loadFallbackIndex = createIndexLoader();

function initWorker() {
    if (typeof Worker === 'undefined') return null;
    try {
        const w = new Worker('/js/search-worker.js', { type: 'module' });
        w.addEventListener('message', handleWorkerMessage);
        w.addEventListener('error', (e) => {
            // Module workers fail asynchronously (e.g. unsupported or failed to load).
            // Switch to the main thread and re-run any search the worker never answered.
            if (e && typeof e.preventDefault === 'function') e.preventDefault();
            if (worker !== w) return;
            worker = null;
            w.terminate();
            if (state.isSearching && state.pendingTray !== null) {
                runFallbackSearch(state.searchId, state.pendingTray);
            }
        });
        return w;
    } catch {
        return null;
    }
}

worker = initWorker();

function handleWorkerMessage(event) {
    const msg = event.data;
    if (!msg || msg.id !== state.searchId) return; // Ignore stale responses

    setSearching(false);
    if (msg.type === 'error') {
        showToast(msg.message);
        return;
    }
    if (msg.type === 'results') {
        onSearchResults(msg);
    }
}

async function runFallbackSearch(id, rawTray) {
    const startTime = performance.now();
    const parsed = parseTray(rawTray);
    try {
        const result = await searchAllLengths(parsed, loadFallbackIndex);
        if (id !== state.searchId) return;
        setSearching(false);
        onSearchResults({ ...result, elapsedMs: performance.now() - startTime });
    } catch (err) {
        if (id !== state.searchId) return;
        setSearching(false);
        showToast(err && err.message ? err.message : 'Search failed.');
    }
}

// ── UI Helpers ──
function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        toastEl.classList.remove('visible');
        toastTimer = null;
    }, 2800);
}

function setSearching(active) {
    state.isSearching = active;
    if (!active) state.pendingTray = null;
    spinner.classList.toggle('active', active);
    spinner.setAttribute('aria-hidden', String(!active));
    btnSubmit.disabled = active;
    btnClear.disabled = active;
}

function updateInputAffordances() {
    const val = trayInput.value;
    const len = val.length;
    charCounter.textContent = len + '/' + MAX_WORD_LEN;
    charCounter.classList.toggle('at-limit', len >= MAX_WORD_LEN);
    btnClear.classList.toggle('visible', len > 0);
    renderTileRack(val);
}

function renderTileRack(trayStr) {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < trayStr.length; i++) {
        const ch = trayStr[i];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = ch === '?' ? 'rack-tile wildcard' : 'rack-tile';
        btn.title = ch === '?' ? 'Wildcard (0 pts) — click to remove' : ch.toUpperCase() + ' — click to remove';
        btn.setAttribute('aria-label', 'Remove ' + (ch === '?' ? 'wildcard' : ch.toUpperCase()) + ' tile');
        btn.dataset.index = String(i);

        const letterNode = document.createTextNode(ch === '?' ? '?' : ch.toUpperCase());
        btn.appendChild(letterNode);

        const pts = document.createElement('span');
        pts.className = 'rack-tile-pts';
        pts.textContent = ch === '?' ? '0' : String(TILE_VALUES[ch.charCodeAt(0) - ASCII_a] || 0);
        btn.appendChild(pts);

        frag.appendChild(btn);
    }
    tileRack.replaceChildren(frag);
}

// ── Search Execution ──
function triggerSearch(rawValue, { syncUrl = true } = {}) {
    const clean = sanitizeTray(rawValue);
    trayInput.value = clean;
    updateInputAffordances();

    const parsed = parseTray(clean);
    if (!parsed.valid) {
        showToast('Please enter at least 2 characters (letters or ? wildcards).');
        trayInput.focus();
        return;
    }

    if (syncUrl) {
        const url = new URL(window.location.href);
        url.searchParams.set('q', clean);
        window.history.replaceState(null, '', url.toString());
    }

    state.searchId++;
    const currentId = state.searchId;
    state.selectedLength = null;
    state.containsFilter = '';
    filterInput.value = '';

    emptyState.hidden = true;
    setSearching(true);
    state.pendingTray = clean;

    if (worker) {
        worker.postMessage({ type: 'search', id: currentId, rawTray: clean });
    } else {
        runFallbackSearch(currentId, clean);
    }
}

function onSearchResults(data) {
    state.lastSearch = data;
    buildLengthChips(data.groups, data.totalFound);
    renderResults();
}

function buildLengthChips(groups, totalFound) {
    const frag = document.createDocumentFragment();

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'md-filter-chip';
    allBtn.dataset.len = 'all';
    allBtn.setAttribute('aria-pressed', String(state.selectedLength === null));
    allBtn.appendChild(document.createTextNode('All '));
    const allBadge = document.createElement('span');
    allBadge.className = 'chip-badge';
    allBadge.textContent = totalFound.toLocaleString();
    allBtn.appendChild(allBadge);
    frag.appendChild(allBtn);

    for (let i = 0; i < groups.length; i++) {
        const g = groups[i];
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'md-filter-chip';
        chip.dataset.len = String(g.length);
        chip.setAttribute('aria-pressed', String(state.selectedLength === g.length));
        chip.appendChild(document.createTextNode(g.length + 'L '));
        const badge = document.createElement('span');
        badge.className = 'chip-badge';
        badge.textContent = g.results.length.toLocaleString();
        chip.appendChild(badge);
        frag.appendChild(chip);
    }

    lengthChips.replaceChildren(frag);
}

// ── Result Rendering ──
function createWordChip(item) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = item.score >= HIGH_SCORE_THRESHOLD ? 'word-chip high-score' : 'word-chip';
    btn.dataset.word = item.word;
    btn.dataset.score = String(item.score);
    btn.title = 'Copy ' + item.word.toUpperCase() + ' (' + item.score + ' pts)';

    const wordSpan = document.createElement('span');
    wordSpan.className = 'word-text';

    if (item.wildMask === 0) {
        wordSpan.textContent = item.word;
    } else {
        for (let i = 0; i < item.word.length; i++) {
            if ((item.wildMask & (1 << i)) !== 0) {
                const wildSpan = document.createElement('span');
                wildSpan.className = 'word-wild';
                wildSpan.textContent = item.word[i];
                wordSpan.appendChild(wildSpan);
            } else {
                wordSpan.appendChild(document.createTextNode(item.word[i]));
            }
        }
    }

    const scoreSpan = document.createElement('span');
    scoreSpan.className = 'word-score';
    scoreSpan.textContent = String(item.score);

    btn.appendChild(wordSpan);
    btn.appendChild(scoreSpan);
    return btn;
}

function renderChunkedGrid(container, items, pageSize) {
    let rendered = 0;
    const grid = document.createElement('div');
    grid.className = 'words-grid';
    container.appendChild(grid);

    let moreWrap = null;
    let moreBtn = null;

    function appendNextChunk() {
        const end = Math.min(rendered + pageSize, items.length);
        const frag = document.createDocumentFragment();
        for (let i = rendered; i < end; i++) {
            frag.appendChild(createWordChip(items[i]));
        }
        grid.appendChild(frag);
        rendered = end;

        const remaining = items.length - rendered;
        if (remaining > 0) {
            if (!moreWrap) {
                moreWrap = document.createElement('div');
                moreWrap.className = 'load-more-wrap';
                moreBtn = document.createElement('button');
                moreBtn.type = 'button';
                moreBtn.className = 'md-tonal-btn';
                moreBtn.addEventListener('click', appendNextChunk);
                moreWrap.appendChild(moreBtn);
                container.appendChild(moreWrap);
            }
            const nextBatch = Math.min(remaining, pageSize);
            moreBtn.textContent = 'Show ' + nextBatch.toLocaleString() + ' more (' + remaining.toLocaleString() + ' left)';
        } else if (moreWrap) {
            moreWrap.remove();
            moreWrap = null;
        }
    }

    appendNextChunk();
}

function renderResults() {
    const data = state.lastSearch;
    if (!data) {
        controlsBar.hidden = true;
        emptyState.hidden = false;
        resultsArea.replaceChildren();
        return;
    }

    emptyState.hidden = true;
    controlsBar.hidden = data.totalFound === 0;

    if (data.totalFound === 0) {
        const card = document.createElement('div');
        card.className = 'no-results-card';
        const h3 = document.createElement('h3');
        h3.textContent = 'No matching words found';
        const p = document.createElement('p');
        p.textContent = 'Try adding a wildcard (?) or checking your letters.';
        card.appendChild(h3);
        card.appendChild(p);
        resultsArea.replaceChildren(card);
        return;
    }

    const filterStr = state.containsFilter;
    const selectedLen = state.selectedLength;

    // Collect filtered groups
    const filteredGroups = [];
    let visibleCount = 0;

    for (let i = 0; i < data.groups.length; i++) {
        const g = data.groups[i];
        if (selectedLen !== null && g.length !== selectedLen) continue;

        let list = g.results;
        if (filterStr) {
            list = list.filter((item) => item.word.includes(filterStr));
        }
        if (list.length > 0) {
            filteredGroups.push({ length: g.length, results: list });
            visibleCount += list.length;
        }
    }

    // Update summary bar
    const showingFiltered = filterStr || selectedLen !== null;
    resultsCount.textContent = showingFiltered
        ? visibleCount.toLocaleString() + ' of ' + data.totalFound.toLocaleString() + ' words'
        : data.totalFound.toLocaleString() + (data.totalFound === 1 ? ' word' : ' words');
    resultsMeta.textContent = data.totalCompares.toLocaleString() + ' ops · ' + data.elapsedMs.toFixed(1) + ' ms';

    const frag = document.createDocumentFragment();

    if (visibleCount === 0) {
        const card = document.createElement('div');
        card.className = 'no-results-card';
        const h3 = document.createElement('h3');
        h3.textContent = 'No words match your filter';
        const p = document.createElement('p');
        p.textContent = 'Clear the "Contains" filter or choose another word length.';
        card.appendChild(h3);
        card.appendChild(p);
        frag.appendChild(card);
        resultsArea.replaceChildren(frag);
        return;
    }

    if (state.sortMode === 'length') {
        for (let i = 0; i < filteredGroups.length; i++) {
            const g = filteredGroups[i];
            const sorted = g.results.slice().sort((a, b) =>
                b.score - a.score || a.word.localeCompare(b.word)
            );

            const section = document.createElement('article');
            section.className = 'result-group';

            const header = document.createElement('div');
            header.className = 'result-group-header';

            const title = document.createElement('h2');
            title.className = 'result-group-title';
            title.textContent = g.length + '-Letter Words';

            const pill = document.createElement('span');
            pill.className = 'group-count-pill';
            pill.textContent = sorted.length.toLocaleString();
            title.appendChild(pill);

            header.appendChild(title);
            section.appendChild(header);
            renderChunkedGrid(section, sorted, PAGE_SIZE_GROUP);
            frag.appendChild(section);
        }
    } else {
        // Flat list sorted by Score (default) or A–Z
        const flat = [];
        for (let i = 0; i < filteredGroups.length; i++) {
            const list = filteredGroups[i].results;
            for (let k = 0; k < list.length; k++) {
                flat.push(list[k]);
            }
        }

        if (state.sortMode === 'score') {
            flat.sort((a, b) =>
                b.score - a.score || b.word.length - a.word.length || a.word.localeCompare(b.word)
            );
        } else {
            flat.sort((a, b) => a.word.localeCompare(b.word));
        }

        const section = document.createElement('article');
        section.className = 'result-group';

        const header = document.createElement('div');
        header.className = 'result-group-header';

        const title = document.createElement('h2');
        title.className = 'result-group-title';
        title.textContent = selectedLen !== null
            ? selectedLen + '-Letter Words'
            : (state.sortMode === 'score' ? 'Top Scoring Words' : 'All Words (A–Z)');

        const pill = document.createElement('span');
        pill.className = 'group-count-pill';
        pill.textContent = flat.length.toLocaleString();
        title.appendChild(pill);

        header.appendChild(title);
        section.appendChild(header);
        renderChunkedGrid(section, flat, PAGE_SIZE_FLAT);
        frag.appendChild(section);
    }

    resultsArea.replaceChildren(frag);
}

// ── Clear & Reset ──
function doClear() {
    state.searchId++;
    state.lastSearch = null;
    state.selectedLength = null;
    state.containsFilter = '';
    trayInput.value = '';
    filterInput.value = '';
    setSearching(false);
    updateInputAffordances();
    renderResults();

    const url = new URL(window.location.href);
    if (url.searchParams.has('q')) {
        url.searchParams.delete('q');
        window.history.replaceState(null, '', url.toString());
    }
    trayInput.focus();
}

// ── Theme Toggle ──
function getEffectiveTheme() {
    const explicit = document.documentElement.getAttribute('data-theme');
    if (explicit === 'dark' || explicit === 'light') return explicit;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function updateThemeIcons() {
    const isDark = getEffectiveTheme() === 'dark';
    iconThemeDark.hidden = isDark;
    iconThemeLight.hidden = !isDark;
    btnTheme.setAttribute('aria-label', isDark ? 'Switch to Sonoran Daylight theme' : 'Switch to Sonoran Dusk theme');
    btnTheme.title = isDark ? 'Switch to Sonoran Daylight' : 'Switch to Sonoran Dusk';
}

btnTheme.addEventListener('click', () => {
    const next = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('wf-theme', next); } catch {}
    updateThemeIcons();
});

updateThemeIcons();
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', updateThemeIcons);

// ── Event Listeners ──
form.addEventListener('submit', (e) => {
    e.preventDefault();
    triggerSearch(trayInput.value);
});

btnClear.addEventListener('click', doClear);

brandLink.addEventListener('click', (e) => {
    e.preventDefault();
    doClear();
});

trayInput.addEventListener('input', () => {
    const cursorPos = trayInput.selectionStart;
    const raw = trayInput.value;
    const clean = sanitizeTray(raw);
    if (clean !== raw) {
        const diff = raw.length - clean.length;
        trayInput.value = clean;
        if (typeof cursorPos === 'number') {
            const nextPos = Math.max(0, cursorPos - diff);
            trayInput.setSelectionRange(nextPos, nextPos);
        }
    }
    updateInputAffordances();
});

// Tap a tile in the rack preview to remove it
tileRack.addEventListener('click', (e) => {
    const tile = e.target.closest('.rack-tile');
    if (!tile) return;
    const idx = Number(tile.dataset.index);
    const val = trayInput.value;
    if (idx >= 0 && idx < val.length) {
        trayInput.value = val.slice(0, idx) + val.slice(idx + 1);
        updateInputAffordances();
        trayInput.focus();
    }
});

// Example quick-try chips
for (const btn of exampleButtons) {
    btn.addEventListener('click', () => {
        triggerSearch(btn.dataset.example || '');
    });
}

// Sort segmented buttons
for (const btn of sortButtons) {
    btn.addEventListener('click', () => {
        const mode = btn.dataset.sort;
        if (!mode || mode === state.sortMode) return;
        state.sortMode = mode;
        for (const b of sortButtons) {
            b.setAttribute('aria-pressed', String(b.dataset.sort === mode));
        }
        renderResults();
    });
}

// Length filter chips
lengthChips.addEventListener('click', (e) => {
    const chip = e.target.closest('.md-filter-chip');
    if (!chip) return;
    const rawLen = chip.dataset.len;
    state.selectedLength = rawLen === 'all' ? null : Number(rawLen);
    for (const c of lengthChips.querySelectorAll('.md-filter-chip')) {
        const isSelected = (state.selectedLength === null && c.dataset.len === 'all') ||
                           (state.selectedLength !== null && Number(c.dataset.len) === state.selectedLength);
        c.setAttribute('aria-pressed', String(isSelected));
    }
    renderResults();
});

// Live "Contains" filter
filterInput.addEventListener('input', () => {
    const clean = filterInput.value.toLowerCase().replace(/[^a-z]/g, '');
    if (clean !== filterInput.value) filterInput.value = clean;
    state.containsFilter = clean;
    renderResults();
});

// Click any word chip to copy to clipboard
resultsArea.addEventListener('click', async (e) => {
    const chip = e.target.closest('.word-chip');
    if (!chip) return;
    const word = (chip.dataset.word || '').toUpperCase();
    const score = chip.dataset.score || '0';
    if (!word) return;

    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(word);
        } else {
            const ta = document.createElement('textarea');
            ta.value = word;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
        }
        showToast('Copied "' + word + '" (' + score + ' pts)');
    } catch {
        showToast(word + ' — ' + score + ' pts');
    }
});

// Keyboard shortcuts: '/' focuses search, 'Escape' clears
document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement !== trayInput && document.activeElement !== filterInput) {
        e.preventDefault();
        trayInput.focus();
        trayInput.select();
    } else if (e.key === 'Escape') {
        if (document.activeElement === filterInput) {
            // Esc in the filter only touches the filter: clear it, or leave the box if already empty
            if (filterInput.value) {
                filterInput.value = '';
                state.containsFilter = '';
                renderResults();
            } else {
                filterInput.blur();
            }
        } else if (trayInput.value || state.lastSearch) {
            doClear();
        }
    }
});

// Top App Bar scroll elevation
window.addEventListener('scroll', () => {
    topAppBar.classList.toggle('scrolled', window.scrollY > 4);
}, { passive: true });

// ── Boot: restore query from ?q=... if present ──
const initialQuery = new URLSearchParams(window.location.search).get('q');
if (initialQuery) {
    const clean = sanitizeTray(initialQuery);
    if (clean.length >= MIN_WORD_LEN) {
        triggerSearch(clean, { syncUrl: false });
    } else {
        trayInput.value = clean;
        updateInputAffordances();
    }
} else {
    updateInputAffordances();
}

// ── Register Offline Service Worker ──
if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
}
