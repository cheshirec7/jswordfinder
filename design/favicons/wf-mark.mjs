// Usage: node design/favicons/wf-mark.mjs <safari-pinned-tab.svg out> <color preview .html out>
// Render the .html at 512x512 with a transparent background to get android-icon-512x512.png.
// WF mark modelled on the PSD's Birch Std lettering: condensed, heavy, wedge serifs.
import fs from 'node:fs';
const T = 106, B = 430, S = T + 14, J = T + 28, TIP = T + 6;
const lineAt = (a, b) => (y) => a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]);
const at = (l, y) => [lineAt(...l)(y), y];
function cross(a, b) {
    const f = lineAt(...a), g = lineAt(...b);
    let lo = S, hi = B;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; ((f(lo) - g(lo)) * (f(m) - g(m)) <= 0) ? hi = m : lo = m; }
    return [f(lo), lo];
}
// W: thick, thin, thick, thin strokes (each edge from its top at S to the baseline B)
const s1L = [[104, S], [160, B]], s1R = [[152, S], [178, B]];
const s2L = [[184, S], [161, B]], s2R = [[206, S], [178, B]];
const s3L = [[188, S], [230, B]], s3R = [[236, S], [250, B]];
const s4L = [[250, S], [231, B]], s4R = [[272, S], [250, B]];
const W = [
    [88, T], [168, T], [168, TIP], at(s1R, J), cross(s1R, s2L), at(s2L, J),
    [176, TIP], [176, T], [240, T], [240, TIP], at(s3R, J), cross(s3R, s4L), at(s4L, J),
    [246, TIP], [246, T], [288, T], [288, TIP], at(s4R, J),
    [250, B], [230, B], cross(s2R, s3L), [178, B], [160, B], at(s1L, J), [88, TIP]
];
const F = [
    [298, T], [424, T], [424, T + 100], [416, T + 100], [404, T + 22], [366, T + 22],
    [366, 258], [392, 258], [396, 240], [404, 240], [404, 300], [396, 300], [392, 280], [366, 280],
    [366, B - 24], [390, B - 8], [390, B], [296, B], [296, B - 8], [318, B - 24], [318, T + 28], [298, TIP]
];
const fmt = (n) => String(Math.round(n * 10) / 10);
const poly = (pts) => 'M' + pts.map(([x, y]) => fmt(x) + ' ' + fmt(y)).join('L') + 'Z';
const circle = 'M256 0A256 256 0 1 1 256 512A256 256 0 1 1 256 0Z';
const letters = poly(W) + poly(F);
const [pinnedOut, htmlOut] = process.argv.slice(2);
fs.writeFileSync(pinnedOut, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="#000" fill-rule="evenodd" d="${circle}${letters}"/></svg>\n`);
const color = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><path fill="#333333" d="${circle}"/><path fill="#ffffff" d="${letters}"/></svg>`;
fs.writeFileSync(htmlOut, `<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{display:block}</style></head><body>${color}</body></html>`);
console.log('ok');
