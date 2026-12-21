# Visual Improvements Design

**Date:** 2026-04-17  
**Scope:** CSS-only changes to `index.html`

## Goal

Make results fill the full viewport width and increase word font size for easier scanning.

## Changes

### 1. Remove `main` width cap

```css
main {
    max-width: none;
    padding: 0 1.5rem;
}
```

### 2. Larger words with more breathing room

```css
.words_container {
    font-size: 1.35rem;
    gap: 4px;
}

.words_container div {
    padding: 4px 10px;
}

.words_container .score {
    font-size: 0.65em;
}
```

### 3. Increased body top padding

```css
body {
    padding-top: 5rem;
}
```

## Files Changed

| File | Change |
|---|---|
| `index.html` | CSS `<style>` block only — 5 property updates |
