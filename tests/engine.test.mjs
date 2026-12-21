import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    sanitizeTray,
    parseTray,
    parseWordListText,
    buildWordListIndex,
    popcount32,
    searchWordList,
    createIndexLoader,
    searchAllLengths
} from '../site/js/engine.js';

const WORDLISTS_DIR = path.resolve(import.meta.dirname, '../site/wordlists');

test('sanitizeTray lowercases, strips invalid chars globally, and caps at 24', () => {
    assert.equal(sanitizeTray('QuIxOt?123!@#'), 'quixot?');
    assert.equal(sanitizeTray('  A B C ?  '), 'abc?');
    assert.equal(sanitizeTray('abcdefghijklmnopqrstuvwxyz'), 'abcdefghijklmnopqrstuvwx');
    assert.equal(sanitizeTray(''), '');
});

test('parseTray computes counts, wildcards, mask, and validity', () => {
    const p = parseTray('aA?z');
    assert.equal(p.valid, true);
    assert.equal(p.letterCount, 3);
    assert.equal(p.wildCount, 1);
    assert.equal(p.maxLen, 4);
    assert.equal(p.letterCounts[0], 2);  // 'a'
    assert.equal(p.letterCounts[25], 1); // 'z'
    assert.equal(popcount32(p.trayMask), 2);

    assert.equal(parseTray('a').valid, false);
    assert.equal(parseTray('?').valid, false);
    assert.equal(parseTray('??').valid, true);
});

test('parseWordListText parses all 23 real wordlist files without eval', () => {
    let totalWords = 0;
    for (let len = 2; len <= 24; len++) {
        const text = fs.readFileSync(path.join(WORDLISTS_DIR, `wl_${len}.js`), 'utf8');
        const words = parseWordListText(text);
        assert.ok(words.length > 0, `wl_${len}.js should have words`);
        for (const w of words) {
            assert.equal(w.length, len, `word "${w}" in wl_${len}.js should have length ${len}`);
            assert.match(w, /^[a-z]+$/);
        }
        totalWords += words.length;
    }
    assert.ok(totalWords > 200000);
});

test('searchWordList finds exact matches with correct WWF scores', () => {
    const words = ['quiz', 'quit', 'zips', 'aqua', 'quix'];
    const index = buildWordListIndex(words);
    const parsed = parseTray('quizt');
    const res = searchWordList(index, parsed, 4);

    const byWord = new Map(res.results.map((r) => [r.word, r]));
    assert.deepEqual([...byWord.keys()].sort(), ['quit', 'quiz']);
    // q=10, u=2, i=1, z=10 -> 23
    assert.equal(byWord.get('quiz').score, 23);
    assert.equal(byWord.get('quiz').wildMask, 0);
    // q=10, u=2, i=1, t=1 -> 14
    assert.equal(byWord.get('quit').score, 14);
});

test('searchWordList scores wildcard-covered letters as 0 and sets wildMask', () => {
    const words = ['quixote', 'quizzes', 'example'];
    const index = buildWordListIndex(words);
    const parsed = parseTray('quixot?');
    const res = searchWordList(index, parsed, 7);

    assert.equal(res.results.length, 1);
    const match = res.results[0];
    assert.equal(match.word, 'quixote');
    // q=10, u=2, i=1, x=8, o=1, t=1, e=0 (wildcard!) => 23
    assert.equal(match.score, 23);
    // 'e' is at index 6 => bit 6 set (1 << 6 = 64)
    assert.equal(match.wildMask, 1 << 6);
});

test('searchWordList all-wildcard fast path returns all words with score 0', () => {
    const words = ['aa', 'qi', 'za'];
    const index = buildWordListIndex(words);
    const parsed = parseTray('???');
    const res = searchWordList(index, parsed, 2);

    assert.equal(res.results.length, 3);
    for (const r of res.results) {
        assert.equal(r.score, 0);
        assert.equal(r.wildMask, 0b11);
    }
});

test('searchWordList scores real tiles when wildcards alone could cover the word', () => {
    const words = ['aa', 'qi', 'za'];
    const index = buildWordListIndex(words);
    const res = searchWordList(index, parseTray('q??'), 2);
    const byWord = new Map(res.results.map((r) => [r.word, r]));

    assert.equal(res.results.length, 3);
    // Q is a real tile (10), I comes from a wildcard (0)
    assert.equal(byWord.get('qi').score, 10);
    assert.equal(byWord.get('qi').wildMask, 1 << 1);
    // No real tiles used: both letters are wildcards
    assert.equal(byWord.get('aa').score, 0);
    assert.equal(byWord.get('aa').wildMask, 0b11);
});

test('24-letter word search works on fixed wl_24.js', () => {
    const text = fs.readFileSync(path.join(WORDLISTS_DIR, 'wl_24.js'), 'utf8');
    const words = parseWordListText(text);
    assert.equal(words.length, 9);
    const index = buildWordListIndex(words);
    const parsed = parseTray('overintellectualizations');
    const res = searchWordList(index, parsed, 24);
    assert.equal(res.results.length, 1);
    assert.equal(res.results[0].word, 'overintellectualizations');
});

function fileFetch(calls) {
    return async (url) => {
        calls.push(url);
        const file = path.join(WORDLISTS_DIR, path.basename(url));
        if (!fs.existsSync(file)) return { ok: false, status: 404, text: async () => '' };
        return { ok: true, status: 200, text: async () => fs.readFileSync(file, 'utf8') };
    };
}

test('createIndexLoader fetches each length once, including concurrent requests', async () => {
    const calls = [];
    const load = createIndexLoader(fileFetch(calls));
    const [a, b] = await Promise.all([load(2), load(2)]);
    await load(2);
    assert.equal(a, b);
    assert.deepEqual(calls, ['/wordlists/wl_2.js']);
});

test('createIndexLoader drops a failed load so it can be retried', async () => {
    let fail = true;
    const load = createIndexLoader(async (url) => (fail
        ? { ok: false, status: 503, text: async () => '' }
        : { ok: true, status: 200, text: async () => fs.readFileSync(path.join(WORDLISTS_DIR, 'wl_2.js'), 'utf8') }));
    await assert.rejects(load(2), /2-letter word list \(503\)/);
    fail = false;
    const index = await load(2);
    assert.ok(index.words.length > 0);
});

test('searchAllLengths searches every length longest first and skips empty groups', async () => {
    const calls = [];
    const result = await searchAllLengths(parseTray('qat'), createIndexLoader(fileFetch(calls)));
    assert.equal(calls.length, 2); // lengths 3 and 2
    assert.deepEqual(result.groups.map((g) => g.length), [3, 2]);
    assert.equal(result.tray, 'qat');
    assert.equal(result.totalFound, result.groups.reduce((n, g) => n + g.results.length, 0));
    const words = result.groups.flatMap((g) => g.results.map((r) => r.word)).sort();
    assert.deepEqual(words, ['at', 'qat', 'ta']);
});
