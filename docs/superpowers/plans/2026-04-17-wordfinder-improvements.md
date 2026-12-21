# JSWordfinder Improvements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add per-word WWF scoring, sort all results by score, lazy-load wordlists on demand, and remove Bootstrap.

**Architecture:** All logic lives in `js/wordfinder.js` (extracted from inline `<script>`). Wordlists are fetched on demand via `fetch()` and cached in `window.wl`. Results are collected as `{word, score}` objects, flattened across all word lengths, and sorted descending by score before rendering. No build step, no external dependencies after Bootstrap removal.

**Tech Stack:** Vanilla JS (ES5-compatible), CSS, no libraries

---

## File Map

| File | Change | Responsibility |
|---|---|---|
| `index.html` | Modify | Markup, inline CSS, no inline JS |
| `js/wordfinder.js` | Create | All application logic |

---

## Task 1: Extract JS to `js/wordfinder.js` + fix timing

**Files:**
- Create: `js/wordfinder.js`
- Modify: `index.html`

The current inline `<script>` block (lines 180–441) moves to its own file. The two placeholder `window.wl.push` calls in `<head>` move to the top of the new file. The 23 wordlist `<script>` tags stay for now (removed in Task 3). The timing bug (`Date.getMilliseconds`) is fixed here.

- [ ] **Step 1: Create `js/wordfinder.js`**

Copy the full content of the inline `<script>` block (everything between `<script>` and `</script>` at the bottom of `<body>`) and paste it as the entire content of `js/wordfinder.js`. Then make the two small timing changes below.

At the top of `js/wordfinder.js`, add the `window.wl` initialization (currently in `<head>`):

```js
'use strict';

window.wl = [];

const ASCII_a = 97,
    ASCII_z = 122,
    NUM_WORDLIST_FILES = 24;

let letter_counts_arr = [],
    promises_arr = [],
    len_letters = 0,
    wild_count = 0,
    ana_key_len = 0,
    new_tray = '',
    start_time = 0,

    form = document.getElementById('theform'),
    results_area = document.getElementById('results_area'),
    spinner = document.getElementById('spinner'),
    btnSubmit = document.getElementById('btnSubmit'),
    btnClear = document.getElementById('btnClear'),
    tray = document.getElementById('tray'),
    msg = document.getElementById('msg'),
    toastElList = [].slice.call(document.querySelectorAll('.toast')),
    toastList = toastElList.map(function (toastEl) {
        return new bootstrap.Toast(toastEl);
    });
```

Note: `start_millis` is renamed to `start_time` here.

- [ ] **Step 2: Fix timing in `js/wordfinder.js`**

In `processForm`, change:
```js
start_millis = new Date().getMilliseconds();
```
to:
```js
start_time = performance.now();
```

In `outputHTML`, change:
```js
html += total_compares + ' compares, ' + total_found + ' results in ' + ((new Date().getMilliseconds() - start_millis)) + 'ms';
```
to:
```js
html += total_compares + ' compares, ' + total_found + ' results in ' + (performance.now() - start_time).toFixed(1) + 'ms';
```

- [ ] **Step 3: Update `index.html`**

Remove the entire inline `<script>` block at the bottom of `<body>` (lines 180–441). Replace with:
```html
<script src="/js/wordfinder.js"></script>
```

Remove the `<script>` block in `<head>` that initializes `window.wl`:
```html
<script>
    window.wl = [];
    window.wl.push(['placeholder']);
    window.wl.push(['placeholder']);
</script>
```
(This is now at the top of `js/wordfinder.js`.)

Keep the 23 wordlist `<script>` tags — they are removed in Task 3.

- [ ] **Step 4: Verify in browser**

Open `http://wwf.test`. Enter `abeist` and click Find.

Expected: Results appear grouped by length as before ("6 Letter Words", "5 Letter Words", etc.). No console errors. Check the footer line — it should now show a decimal like `12.3ms` instead of an integer.

- [ ] **Step 5: Commit**

```bash
git add js/wordfinder.js index.html
git commit -m "refactor: extract JS to wordfinder.js, fix timing with performance.now()"
```

---

## Task 2: Add scoring + flat sorted results

**Files:**
- Modify: `js/wordfinder.js`
- Modify: `index.html` (CSS only)

Add WWF tile values, compute scores inline during word matching, store results as `{word, score}` objects, flatten and sort descending by score, render as a single list.

- [ ] **Step 1: Add `TILE_VALUES` constant to `js/wordfinder.js`**

After the `ASCII_a`/`ASCII_z`/`NUM_WORDLIST_FILES` constants, add:

```js
const TILE_VALUES = [1,4,4,2,1,4,3,3,1,10,5,2,4,2,1,4,10,1,1,1,2,5,4,8,3,10];
// index:           a b c d e f g h i j  k l m n o p q  r s t u v w x y z
```

- [ ] **Step 2: Update `WordList` constructor**

Replace the existing constructor with:

```js
function WordList(local_ana_key_len, local_letter_counts_arr, local_wild_count) {
    this.ana_key_len = local_ana_key_len;
    this.letter_counts_arr = local_letter_counts_arr;
    this.wild_count = local_wild_count;
    this.results = [];
    this.num_compares = 0;
}
```

- [ ] **Step 3: Update `getResults` (no wildcards)**

Replace the existing `getResults` method:

```js
WordList.prototype.getResults = function () {
    let i, j, k, m, idx = 0,
        local_letter_counts_arr = [],
        can_make_word = true,
        score = 0,
        word_list = window.wl[this.ana_key_len];

    for (i = 0, j = word_list.length; i < j; i++) {
        local_letter_counts_arr = this.letter_counts_arr.slice(0, this.letter_counts_arr.length);
        can_make_word = true;
        score = 0;
        for (k = 0, m = this.ana_key_len; k < m; k++) {
            idx = word_list[i].charCodeAt(k) - ASCII_a;
            this.num_compares++;
            if (local_letter_counts_arr[idx] === 0) {
                can_make_word = false;
                break;
            }
            local_letter_counts_arr[idx] -= 1;
            score += TILE_VALUES[idx];
        }
        if (can_make_word) {
            this.results.push({word: word_list[i], score: score});
        }
    }
};
```

- [ ] **Step 4: Update `getResultsWild` (with wildcards)**

Replace the existing `getResultsWild` method:

```js
WordList.prototype.getResultsWild = function () {
    let i, j, k, m, idx = 0, wild_avail = 0,
        local_letter_counts_arr = [],
        can_make_word = true,
        score = 0,
        word_list = window.wl[this.ana_key_len];

    for (i = 0, j = word_list.length; i < j; i++) {
        local_letter_counts_arr = this.letter_counts_arr.slice(0, this.letter_counts_arr.length);
        wild_avail = this.wild_count;
        can_make_word = true;
        score = 0;
        for (k = 0, m = this.ana_key_len; k < m; k++) {
            idx = word_list[i].charCodeAt(k) - ASCII_a;
            this.num_compares++;
            if (local_letter_counts_arr[idx] === 0) {
                if (wild_avail > 0) {
                    wild_avail--;
                    // wildcard covers this letter: contributes 0 points
                } else {
                    can_make_word = false;
                    break;
                }
            } else {
                local_letter_counts_arr[idx] -= 1;
                score += TILE_VALUES[idx];
            }
        }
        if (can_make_word) {
            this.results.push({word: word_list[i], score: score});
        }
    }
};
```

- [ ] **Step 5: Update `createPromise` — handle all-wildcard case**

Replace the existing `createPromise` function:

```js
function createPromise(local_ana_key_len) {
    return new Promise(function (resolve) {
        let o_result = new WordList(local_ana_key_len, letter_counts_arr, wild_count);
        if (wild_count === 0) {
            o_result.getResults();
        } else if (wild_count < local_ana_key_len) {
            o_result.getResultsWild();
        } else {
            // All letters are wildcards: every word at this length is valid, score = 0
            let word_list = window.wl[local_ana_key_len];
            for (let k = 0, m = word_list.length; k < m; k++) {
                o_result.results.push({word: word_list[k], score: 0});
            }
        }
        resolve(o_result);
    });
}
```

- [ ] **Step 6: Update `outputHTML`**

Replace the existing `outputHTML` function entirely:

```js
function outputHTML(arr_results_arr) {
    let i, j, total_found = 0, total_compares = 0,
        all_results = [];

    for (i = 0, j = arr_results_arr.length; i < j; i++) {
        total_compares += arr_results_arr[i].num_compares;
        total_found += arr_results_arr[i].results.length;
        all_results = all_results.concat(arr_results_arr[i].results);
    }

    all_results.sort(function (a, b) {
        return b.score - a.score || a.word.localeCompare(b.word);
    });

    let html = '';
    if (all_results.length === 0) {
        html = '<p class="noresults">No words found.</p>';
    } else {
        html += '<div class="words_container">';
        for (i = 0, j = all_results.length; i < j; i++) {
            html += '<div>'
                  + '<span class="word">' + all_results[i].word + '</span>'
                  + '<span class="score">' + all_results[i].score + '</span>'
                  + '</div>';
        }
        html += '</div>';
    }

    html += '<div id="results_footer">';
    html += total_compares + ' compares, ' + total_found + ' results in '
          + (performance.now() - start_time).toFixed(1) + 'ms';
    html += '</div>';

    results_area.innerHTML = html;
    initGlobals();
}
```

- [ ] **Step 7: Update CSS in `index.html`**

Replace the existing `.words_container div` rule in the `<style>` block:

```css
.words_container div {
    display: inline-flex;
    align-items: baseline;
    padding: 0 5px;
    gap: 2px;
}

.words_container .word {
    color: #3366ff;
}

.words_container .score {
    color: #999;
    font-size: 0.75em;
}
```

- [ ] **Step 8: Verify in browser**

Open `http://wwf.test`.

Test 1 — no wildcards: Enter `abeist`. Expected: flat list sorted by score, highest first. `BABIES` (12 pts) should appear near the top. Each word shows a gray score number beside it.

Test 2 — with wildcard: Enter `quest?`. Expected: words using `?` show lower scores than they would with real tiles. E.g., if `?` covers `Z`, the word scores without the Z value.

Test 3 — all wildcards: Enter `???`. Expected: short words (2–3 letters) appear with score `0`, sorted alphabetically among themselves (all tied at 0).

Test 4 — no results: Enter `zzz`. Expected: "No words found."

- [ ] **Step 9: Commit**

```bash
git add js/wordfinder.js index.html
git commit -m "feat: add WWF scoring, sort results by score across all lengths"
```

---

## Task 3: Lazy-load wordlists

**Files:**
- Modify: `js/wordfinder.js`
- Modify: `index.html`

Add `loadWordList` which fetches a wordlist file on demand and caches it in `window.wl`. Modify `createPromise` to use it. Remove the 23 `<script>` tags from `index.html`.

- [ ] **Step 1: Add `loadWordList` to `js/wordfinder.js`**

Add this function before `createPromise`:

```js
function loadWordList(len) {
    if (window.wl[len]) {
        return Promise.resolve();
    }
    return fetch('/wordlists/wl_' + len + '.js')
        .then(function (response) {
            if (!response.ok) {
                throw new Error('Failed to load word list (length ' + len + ')');
            }
            return response.text();
        })
        .then(function (text) {
            // The wordlist file calls window.wl.push([...]).
            // Intercept push so the array lands at index `len` regardless of load order.
            window.wl.push = function (arr) { window.wl[len] = arr; };
            new Function(text)();
            delete window.wl.push;
        });
}
```

- [ ] **Step 2: Update `createPromise` to use `loadWordList`**

Replace the existing `createPromise` with an async version that waits for the word list to be available:

```js
function createPromise(local_ana_key_len) {
    return loadWordList(local_ana_key_len).then(function () {
        let o_result = new WordList(local_ana_key_len, letter_counts_arr, wild_count);
        if (wild_count === 0) {
            o_result.getResults();
        } else if (wild_count < local_ana_key_len) {
            o_result.getResultsWild();
        } else {
            let word_list = window.wl[local_ana_key_len];
            for (let k = 0, m = word_list.length; k < m; k++) {
                o_result.results.push({word: word_list[k], score: 0});
            }
        }
        return o_result;
    });
}
```

- [ ] **Step 3: Add fetch error handling in `processForm`**

The existing `.catch` in `processForm` already handles rejections and shows the toast — no change needed. Verify it reads:

```js
}).catch(function (reason) {
    updateUI(false);
    msg.innerText = reason;
    toastList[0].show();
});
```

(This will be updated to use `showToast` in Task 4 when Bootstrap is removed.)

- [ ] **Step 4: Remove wordlist script tags from `index.html`**

Remove these 23 lines from `index.html`:

```html
<script src="/wordlists/wl_2.js"></script>
<script src="/wordlists/wl_3.js"></script>
<script src="/wordlists/wl_4.js"></script>
<script src="/wordlists/wl_5.js"></script>
<script src="/wordlists/wl_6.js"></script>
<script src="/wordlists/wl_7.js"></script>
<script src="/wordlists/wl_8.js"></script>
<script src="/wordlists/wl_9.js"></script>
<script src="/wordlists/wl_10.js"></script>
<script src="/wordlists/wl_11.js"></script>
<script src="/wordlists/wl_12.js"></script>
<script src="/wordlists/wl_13.js"></script>
<script src="/wordlists/wl_14.js"></script>
<script src="/wordlists/wl_15.js"></script>
<script src="/wordlists/wl_16.js"></script>
<script src="/wordlists/wl_17.js"></script>
<script src="/wordlists/wl_18.js"></script>
<script src="/wordlists/wl_19.js"></script>
<script src="/wordlists/wl_20.js"></script>
<script src="/wordlists/wl_21.js"></script>
<script src="/wordlists/wl_22.js"></script>
<script src="/wordlists/wl_23.js"></script>
<script src="/wordlists/wl_24.js"></script>
```

- [ ] **Step 5: Verify in browser**

Open `http://wwf.test`. Open DevTools → Network tab. Enter `abeist` and click Find.

Expected: Network requests appear for `wl_2.js` through `wl_6.js` (6-letter tray = lengths 2–6). Results appear as before (flat sorted list with scores). No console errors.

Search again with the same input. Expected: No new network requests (cached in `window.wl`).

Enter `ab` (2-letter tray). Expected: Only `wl_2.js` is fetched.

- [ ] **Step 6: Commit**

```bash
git add js/wordfinder.js index.html
git commit -m "perf: lazy-load wordlists on demand, cache in window.wl"
```

---

## Task 4: Remove Bootstrap

**Files:**
- Modify: `index.html`
- Modify: `js/wordfinder.js`

Replace Bootstrap CSS, Bootstrap JS, and all Bootstrap-dependent markup and JS with vanilla equivalents.

- [ ] **Step 1: Replace the `<style>` block in `index.html`**

Replace the entire existing `<style>` block with:

```css
<style>
    *, *::before, *::after {
        box-sizing: border-box;
    }

    body {
        margin: 0;
        padding-top: 4.5rem;
        font-family: system-ui, sans-serif;
    }

    /* ── Nav ── */
    .site-nav {
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        background: #59359a;
        color: white;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0.5rem 1rem;
        z-index: 1000;
    }

    .site-title {
        font-size: 1.25rem;
        white-space: nowrap;
    }

    /* ── Form ── */
    .input-row {
        display: flex;
        align-items: center;
        gap: 4px;
    }

    .input-row input[type="text"] {
        font-size: 1rem;
        padding: 0.35rem 0.6rem;
        border: 1px solid #ced4da;
        border-radius: 4px;
        min-width: 0;
        width: 12rem;
    }

    .input-row button {
        background: #ffc107;
        border: none;
        border-radius: 4px;
        padding: 0.35rem 0.7rem;
        font-size: 1rem;
        cursor: pointer;
        white-space: nowrap;
    }

    .input-row button:hover:not(:disabled) {
        background: #e0a800;
    }

    .input-row button:disabled {
        opacity: 0.6;
        cursor: not-allowed;
    }

    /* ── Main ── */
    main {
        max-width: 960px;
        margin: 0 auto;
        padding: 0 1rem;
    }

    /* ── Spinner ── */
    #spinner {
        width: 3rem;
        height: 3rem;
        border: 0.35rem solid #eee;
        border-top-color: #dc3545;
        border-radius: 50%;
        animation: spin 0.75s linear infinite;
        display: none;
        margin: 1.5rem auto;
    }

    @keyframes spin {
        to { transform: rotate(360deg); }
    }

    #spinner.visible {
        display: block;
    }

    /* ── Results ── */
    .words_container {
        display: flex;
        flex-direction: row;
        align-items: center;
        flex-wrap: wrap;
        justify-content: center;
        margin-bottom: 1rem;
        font-family: monospace;
    }

    .words_container div {
        display: inline-flex;
        align-items: baseline;
        padding: 0 5px;
        gap: 2px;
    }

    .words_container .word {
        color: #3366ff;
    }

    .words_container .score {
        color: #999;
        font-size: 0.75em;
    }

    #results_area {
        padding-bottom: 75px;
    }

    #results_area p {
        font-weight: bold;
        margin: 10px 0 0;
        text-align: center;
    }

    #results_footer {
        text-align: center;
        font-size: 12px;
        border-top: 1px solid #eee;
        margin-top: 0.5rem;
        padding-top: 0.5rem;
    }

    /* ── Footer ── */
    footer {
        position: fixed;
        bottom: 0;
        width: 100%;
        background: #59359a;
        color: white;
        text-align: center;
        padding: 0.6rem 1rem 0.7rem;
        font-size: 11px;
        line-height: 15px;
    }

    /* ── Toast ── */
    #toast {
        position: fixed;
        bottom: 70px;
        left: 50%;
        transform: translateX(-50%);
        background: #17a2b8;
        color: white;
        padding: 0.6rem 1.4rem;
        border-radius: 4px;
        font-size: 0.9rem;
        opacity: 0;
        transition: opacity 0.25s ease;
        pointer-events: none;
        z-index: 2000;
        white-space: nowrap;
    }

    #toast.visible {
        opacity: 1;
    }

    /* ── Screen-reader only ── */
    .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0,0,0,0);
        border: 0;
    }

    /* ── Mobile ── */
    @media (max-width: 575px) {
        body {
            padding-top: 5rem;
        }

        .site-title-right {
            display: none;
        }

        .site-nav {
            justify-content: center;
        }
    }
</style>
```

- [ ] **Step 2: Replace `<head>` links in `index.html`**

Remove:
```html
<link href="/css/bootstrap.min.css" rel="stylesheet">
```

Keep the favicon links and meta tags.

- [ ] **Step 3: Replace the `<nav>` in `index.html`**

Replace the existing `<nav>` block with:

```html
<nav class="site-nav">
    <span class="site-title"><b>JSWordfinder</b></span>
    <form id="theform">
        <div class="input-row">
            <button id="btnClear" type="button" title="Clear">X</button>
            <label for="tray" class="sr-only">Tray</label>
            <input type="text" id="tray" name="tray" maxlength="24"
                   required autofocus autocomplete="tray" pattern="[a-z\?]*">
            <button id="btnSubmit" type="submit">Find</button>
        </div>
    </form>
    <span class="site-title-right"><b>JSWordfinder</b></span>
</nav>
```

- [ ] **Step 4: Replace the spinner `<div>` in `<main>`**

Replace:
```html
<div id="spinner" class="spinner-border text-danger d-none" role="status">
    <span class="visually-hidden">Loading...</span>
</div>
```
with:
```html
<div id="spinner" role="status" aria-label="Loading"></div>
```

- [ ] **Step 5: Replace the toast markup in `index.html`**

Remove the entire toast wrapper:
```html
<div aria-live="polite" aria-atomic="true" class="d-flex justify-content-center align-items-center w-100">
    <div class="toast" role="alert" aria-live="assertive" aria-atomic="true">
        <div class="toast-header bg-info text-white">
            <strong class="me-auto">Information</strong>
            <button type="button" class="btn-close" data-bs-dismiss="toast" aria-label="Close"></button>
        </div>
        <div id="msg" class="toast-body"></div>
    </div>
</div>
```

Replace with:
```html
<div id="toast" role="alert" aria-live="assertive"></div>
```

- [ ] **Step 6: Remove Bootstrap JS script tag from `index.html`**

Remove:
```html
<script src="/js/bootstrap.bundle.min.js"></script>
```

- [ ] **Step 7: Update `js/wordfinder.js` — replace Bootstrap Toast with `showToast`**

Remove these variable declarations from the top:
```js
msg = document.getElementById('msg'),
toastElList = [].slice.call(document.querySelectorAll('.toast')),
toastList = toastElList.map(function (toastEl) {
    return new bootstrap.Toast(toastEl);
});
```

The `let` block at the top should now end at `tray = document.getElementById('tray')`:
```js
let letter_counts_arr = [],
    promises_arr = [],
    len_letters = 0,
    wild_count = 0,
    ana_key_len = 0,
    new_tray = '',
    start_time = 0,

    form = document.getElementById('theform'),
    results_area = document.getElementById('results_area'),
    spinner = document.getElementById('spinner'),
    btnSubmit = document.getElementById('btnSubmit'),
    btnClear = document.getElementById('btnClear'),
    tray = document.getElementById('tray');
```

Add `showToast` function after the variable declarations:

```js
function showToast(message) {
    let toast = document.getElementById('toast');
    toast.textContent = message;
    toast.classList.add('visible');
    setTimeout(function () { toast.classList.remove('visible'); }, 3000);
}
```

- [ ] **Step 8: Update `updateUI` in `js/wordfinder.js`**

Replace the existing `updateUI` function. The spinner now uses the `visible` class instead of `d-none`:

```js
function updateUI(disable) {
    if (disable) {
        spinner.classList.add('visible');
    } else {
        spinner.classList.remove('visible');
    }
    btnSubmit.disabled = disable;
    btnClear.disabled = disable;
    tray.disabled = disable;
}
```

- [ ] **Step 9: Replace toast calls in `js/wordfinder.js`**

Find every occurrence of:
```js
msg.innerText = '...';
toastList[0].show();
```

Replace each pair with a single call to `showToast`. There are two occurrences:

In `processForm` (validation failure):
```js
showToast('Please enter at least 2 characters (letters + wildcards).');
```

In the `Promise.all` catch handler:
```js
}).catch(function (reason) {
    updateUI(false);
    showToast(reason);
});
```

- [ ] **Step 10: Verify in browser**

Open `http://wwf.test`. Check:

1. Page loads with purple nav, no Bootstrap — no console errors.
2. Enter `quiz` → results appear sorted by score with gray score numbers.
3. Enter `x` (single letter) → toast notification appears briefly at the bottom, then fades.
4. Resize browser to mobile width (≤575px) → right nav title hides, nav centers.
5. Click Find → spinner appears while loading, disappears when results render.

- [ ] **Step 11: Commit**

```bash
git add index.html js/wordfinder.js
git commit -m "refactor: remove Bootstrap, replace with vanilla CSS/JS"
```

---

## Self-Review Checklist (run before handing off)

- [ ] All 23 wordlist `<script>` tags removed from `index.html`
- [ ] `window.wl = []` present at top of `wordfinder.js`, absent from `index.html`
- [ ] `TILE_VALUES` has 26 entries (verify: `TILE_VALUES.length === 26`)
- [ ] `getResults` and `getResultsWild` both push `{word, score}` to `this.results`
- [ ] `outputHTML` reads `arr_results_arr[i].results` (not `.words_html` / `.results_count`)
- [ ] No reference to `bootstrap` in `wordfinder.js`
- [ ] No reference to `toastList`, `toastElList`, or `msg` in `wordfinder.js`
- [ ] `spinner` toggled via `.visible` class (not `d-none`)
- [ ] `start_millis` fully renamed to `start_time` everywhere
