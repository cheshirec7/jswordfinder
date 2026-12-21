'use strict';

export const ASCII_a = 97;
export const ASCII_z = 122;
export const MIN_WORD_LEN = 2;
export const MAX_WORD_LEN = 24;

// Words With Friends tile point values (a=0 .. z=25)
export const TILE_VALUES = new Uint8Array([
    1, 4, 4, 2, 1, 4, 3, 3, 1, 10, 5, 2, 4,
    2, 1, 4, 10, 1, 1, 1, 2, 5, 4, 8, 3, 10
]);

/**
 * Clean raw user input: lowercase first, keep only a-z and ?, cap at MAX_WORD_LEN.
 */
export function sanitizeTray(raw) {
    if (typeof raw !== 'string') return '';
    return raw.toLowerCase().replace(/[^a-z?]/g, '').slice(0, MAX_WORD_LEN);
}

/**
 * Parse a tray string into letter frequency counts, wildcard count, and a 26-bit letter mask.
 */
export function parseTray(raw) {
    const tray = sanitizeTray(raw);
    const letterCounts = new Uint8Array(26);
    let letterCount = 0;
    let wildCount = 0;
    let trayMask = 0;

    for (let i = 0; i < tray.length; i++) {
        const ch = tray.charCodeAt(i);
        if (ch === 63) { // '?'
            wildCount++;
        } else if (ch >= ASCII_a && ch <= ASCII_z) {
            const idx = ch - ASCII_a;
            letterCounts[idx]++;
            trayMask |= (1 << idx);
            letterCount++;
        }
    }

    const totalLen = Math.min(letterCount + wildCount, MAX_WORD_LEN);
    return {
        tray,
        letterCounts,
        letterCount,
        wildCount,
        maxLen: totalLen,
        trayMask,
        valid: totalLen >= MIN_WORD_LEN
    };
}

/**
 * CSP-safe, zero-eval parser for wordlist files of the form:
 *   window.wl.push(['aa', 'ab', ...]);
 */
export function parseWordListText(text) {
    const start = text.indexOf('[');
    const end = text.lastIndexOf(']');
    if (start === -1 || end === -1 || end <= start) {
        throw new Error('Invalid wordlist format');
    }
    const jsonSlice = text.slice(start, end + 1).replace(/'/g, '"');
    const rawArr = JSON.parse(jsonSlice);
    const words = [];
    for (let i = 0; i < rawArr.length; i++) {
        const item = rawArr[i];
        if (item.indexOf('*') !== -1) {
            const parts = item.split('*');
            for (let p = 0; p < parts.length; p++) {
                if (parts[p]) words.push(parts[p]);
            }
        } else if (item) {
            words.push(item);
        }
    }
    return words;
}

/**
 * Precompute a 26-bit letter-presence bitmask for every word in a list.
 */
export function buildWordListIndex(words) {
    const len = words.length;
    const masks = new Uint32Array(len);
    for (let i = 0; i < len; i++) {
        const w = words[i];
        let mask = 0;
        for (let k = 0; k < w.length; k++) {
            mask |= (1 << (w.charCodeAt(k) - ASCII_a));
        }
        masks[i] = mask;
    }
    return { words, masks };
}

/**
 * Fast 32-bit population count (number of set bits).
 */
export function popcount32(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/**
 * Search a single pre-indexed word list for all words buildable from parsedTray.
 * Uses zero per-word array allocations and O(1) bitmask pre-filtering.
 */
export function searchWordList(index, parsedTray, wordLen) {
    const { words, masks } = index;
    const { letterCounts, wildCount, trayMask } = parsedTray;
    const notTrayMask = (~trayMask) & 0x03ffffff;
    const results = [];
    let compares = 0;

    // Fast path: rack is only wildcards and they cover the whole word.
    // If the rack has any real letters, take the normal path so those tiles are scored.
    if (trayMask === 0 && wildCount >= wordLen) {
        const allWildMask = (1 << wordLen) - 1;
        for (let i = 0; i < words.length; i++) {
            results.push({ word: words[i], score: 0, wildMask: allWildMask });
        }
        return { length: wordLen, results, compares: words.length };
    }

    // Reusable scratch buffer for remaining tile counts (no GC churn)
    const avail = new Uint8Array(26);
    const touched = new Uint8Array(wordLen);

    if (wildCount === 0) {
        avail.set(letterCounts);
        for (let i = 0; i < words.length; i++) {
            compares++;
            if ((masks[i] & notTrayMask) !== 0) continue;

            const w = words[i];
            let ok = true;
            let score = 0;
            let touchedLen = 0;

            for (let k = 0; k < wordLen; k++) {
                const idx = w.charCodeAt(k) - ASCII_a;
                compares++;
                if (avail[idx] === 0) {
                    ok = false;
                    break;
                }
                avail[idx]--;
                touched[touchedLen++] = idx;
                score += TILE_VALUES[idx];
            }

            // Restore only the touched slots
            for (let t = 0; t < touchedLen; t++) {
                avail[touched[t]]++;
            }

            if (ok) {
                results.push({ word: w, score, wildMask: 0 });
            }
        }
    } else {
        avail.set(letterCounts);
        for (let i = 0; i < words.length; i++) {
            compares++;
            const missing = masks[i] & notTrayMask;
            if (missing !== 0 && popcount32(missing) > wildCount) continue;

            const w = words[i];
            let ok = true;
            let score = 0;
            let wildAvail = wildCount;
            let wildMask = 0;
            let touchedLen = 0;

            for (let k = 0; k < wordLen; k++) {
                const idx = w.charCodeAt(k) - ASCII_a;
                compares++;
                if (avail[idx] === 0) {
                    if (wildAvail > 0) {
                        wildAvail--;
                        wildMask |= (1 << k);
                    } else {
                        ok = false;
                        break;
                    }
                } else {
                    avail[idx]--;
                    touched[touchedLen++] = idx;
                    score += TILE_VALUES[idx];
                }
            }

            for (let t = 0; t < touchedLen; t++) {
                avail[touched[t]]++;
            }

            if (ok) {
                results.push({ word: w, score, wildMask });
            }
        }
    }

    return { length: wordLen, results, compares };
}

/**
 * Create a loader that fetches, parses and indexes each word list once.
 * The cache holds promises, so concurrent requests for one length share a fetch;
 * a failed load is dropped from the cache so it can be retried.
 */
export function createIndexLoader(fetchFn = (url) => fetch(url)) {
    const cache = new Map();
    return function loadIndex(len) {
        let promise = cache.get(len);
        if (!promise) {
            promise = Promise.resolve(fetchFn('/wordlists/wl_' + len + '.js'))
                .then((res) => {
                    if (!res.ok) {
                        throw new Error('Failed to load ' + len + '-letter word list (' + res.status + ')');
                    }
                    return res.text();
                })
                .then((text) => buildWordListIndex(parseWordListText(text)));
            promise.catch(() => cache.delete(len));
            cache.set(len, promise);
        }
        return promise;
    };
}

/**
 * Search every word length the parsed tray can make, longest first.
 * Only lengths with at least one match are returned in groups.
 */
export async function searchAllLengths(parsedTray, loadIndex) {
    const lengths = [];
    for (let len = parsedTray.maxLen; len >= MIN_WORD_LEN; len--) {
        lengths.push(len);
    }

    const indices = await Promise.all(lengths.map((len) => loadIndex(len)));

    const groups = [];
    let totalFound = 0;
    let totalCompares = 0;
    for (let i = 0; i < lengths.length; i++) {
        const group = searchWordList(indices[i], parsedTray, lengths[i]);
        totalCompares += group.compares;
        totalFound += group.results.length;
        if (group.results.length > 0) groups.push(group);
    }

    return { tray: parsedTray.tray, groups, totalFound, totalCompares };
}
