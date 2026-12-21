'use strict';

import { parseTray, createIndexLoader, searchAllLengths } from './engine.js';

const loadIndex = createIndexLoader();

self.addEventListener('message', async (event) => {
    const msg = event.data;
    if (!msg || msg.type !== 'search') return;

    const { id, rawTray } = msg;
    const startTime = performance.now();
    const parsed = parseTray(rawTray);

    if (!parsed.valid) {
        self.postMessage({
            type: 'error',
            id,
            message: 'Please enter at least 2 characters (letters + wildcards).'
        });
        return;
    }

    try {
        const result = await searchAllLengths(parsed, loadIndex);
        self.postMessage({
            type: 'results',
            id,
            ...result,
            elapsedMs: performance.now() - startTime
        });
    } catch (err) {
        self.postMessage({
            type: 'error',
            id,
            message: err && err.message ? err.message : 'Search failed.'
        });
    }
});
