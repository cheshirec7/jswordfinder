# JSWordfinder Improvements Design

**Date:** 2026-04-17  
**Project:** JSWordfinder — client-side Words With Friends word finder  
**Scope:** Four improvement areas: results display, scoring, performance, code quality

---

## Goals

1. Show each word's point value and sort all results by score (highest first)
2. Wildcard-covered letters score 0 points
3. Lazy-load wordlist files on demand instead of blocking page load with 23 script tags
4. Extract inline JS into a separate file for maintainability
5. Fix the timing bug (`Date.getMilliseconds` → `performance.now`)

---

## Architecture

The app remains fully client-side. No backend, no build step. Changes are confined to:

- `index.html` — remove wordlist `<script>` tags, add `<script src="/js/wordfinder.js">`
- `js/wordfinder.js` — new file containing all current inline JS, plus the improvements below

---

## 1. Scoring

### Tile values

Add a `TILE_VALUES` array (length 26, indexed a=0 through z=25) with WWF point values:

```
A=1  B=4  C=4  D=2  E=1  F=4  G=3  H=3  I=1  J=10
K=5  L=2  M=4  N=2  O=1  P=4  Q=10 R=1  S=1  T=1
U=2  V=5  W=4  X=8  Y=3  Z=10
```

### Algorithm changes

**`getResults` (no wildcards):**  
Accumulate `score += TILE_VALUES[idx]` for each letter consumed. Store `{word, score}` objects instead of building an HTML string.

**`getResultsWild` (wildcards present):**  
Inline score tracking during the existing match loop:
- When a real tile is consumed: `score += TILE_VALUES[idx]`
- When a wildcard is consumed: `score += 0`

Store `{word, score}` objects instead of building an HTML string.

### WordList object changes

- Remove `words_html` and `results_count` fields
- Add `results` array of `{word, score}` objects

---

## 2. Results display

### Flat sorted list

After `Promise.all` resolves, flatten all `results` arrays from all `WordList` instances into one array. Sort descending by score; break ties alphabetically.

The per-length group headers ("N Letter Words") are removed. All results render in a single `words_container`.

### Word rendering

Each word renders as an inline pair inside the existing `words_container`:

```
[QUIZ 22]  [JINX 18]  [WAXY 17]  [ZAPS 16]
```

Each `<div>` contains:
- A `<span>` for the word (existing blue `#3366ff`)
- A `<span>` for the score in muted gray (e.g., `color: #999`)

### Wild-card-only words

The current code has a special case: when `wild_count >= local_ana_key_len`, the entire word list for that length is valid. Currently this is handled in `outputHTML` after promises resolve, reading directly from `window.wl[i]`.

With lazy loading, `window.wl[i]` may not be populated yet at that point. Instead, move this case into `createPromise`: when `wild_count >= local_ana_key_len`, ensure the word list is fetched (same lazy-load path), then return all words with score 0. This folds the special case into the normal promise/flatten/sort flow.

These words score 0 pts and appear at the bottom of the sorted list, alphabetically among themselves.

### Results footer

Unchanged — shows total compares, total found, elapsed time.

### "No results" state

Unchanged — shows "No words found."

---

## 3. Performance: lazy-load wordlists

### Current behavior

23 `<script>` tags in `<head>` block page load, fetching all wordlists (~several MB) upfront regardless of what the user searches.

### New behavior

- Remove all 23 `<script src="/wordlists/wl_*.js">` tags from `index.html`
- Initialize `window.wl` as a sparse array (index = word length)
- On each search, determine which lengths are needed (2 through `ana_key_len`)
- For each needed length, check `window.wl[len]` — if already populated, use it; if not, `fetch('/wordlists/wl_' + len + '.js')`, evaluate the response text to populate `window.wl[len]`, cache for future searches

### Fetch + eval approach

The existing wordlist files use `window.wl.push([...])`, which relies on sequential load order to land at the right index. Lazy-loading out of order would corrupt the array. To avoid this, intercept `push` temporarily per fetch so the data lands at the correct index:

```js
window.wl.push = (arr) => { window.wl[len] = arr; };
new Function(text)();
delete window.wl.push; // restore Array.prototype.push
```

This requires no changes to the 23 wordlist files. Cached entries in `window.wl` mean each file is fetched at most once per session.

### Integration with existing promise flow

`createPromise` already returns a Promise per word length. Extend it to await the fetch if `window.wl[local_ana_key_len]` is not yet populated before running the match loop.

---

## 4. Code quality

### Extract JS

Move the entire inline `<script>` block from `index.html` to `js/wordfinder.js`. Replace with:

```html
<script src="/js/wordfinder.js"></script>
```

No structural refactoring of the logic beyond what scoring and lazy-loading require.

### Timing fix

Replace:
```js
start_millis = new Date().getMilliseconds();
// ...
(new Date().getMilliseconds() - start_millis)
```

With:
```js
start_time = performance.now();
// ...
(performance.now() - start_time).toFixed(1) + 'ms'
```

`performance.now()` returns a high-resolution timestamp in ms that doesn't reset at second boundaries.

---

## Error handling

- Fetch failures: catch per-fetch errors and show the existing toast with a message like "Failed to load word list."
- Malformed input: unchanged (existing validation + toast flow)

---

## Files changed

| File | Change |
|---|---|
| `index.html` | Remove 23 `<script>` wordlist tags; add `<script src="/js/wordfinder.js">` |
| `js/wordfinder.js` | New file: all current inline JS + scoring + lazy-load + timing fix |

No changes to wordlist files, CSS, Bootstrap, or favicons.
