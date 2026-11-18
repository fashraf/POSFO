import type { PrintLayout, PrintText } from './nativeApp';

/**
 * The receipt as the browser laid it out: every piece of text with its box,
 * size and weight, the rules between sections, and the logo.
 *
 * The app draws this straight onto the printer's picture. The layout is the
 * page's own, so what the Bill Builder shows is still what prints; only the
 * slow step — the app turning HTML into a PDF and the PDF into a picture —
 * is gone.
 *
 * #print-root is hidden on screen, so it is laid out off screen
 * (body.measuring-print) just long enough to be measured.
 */
export function measurePrintLayout(root: HTMLElement): PrintLayout {
  document.body.classList.add('measuring-print');
  try {
    return measure(root);
  } finally {
    document.body.classList.remove('measuring-print');
  }
}

const RTL_CHAR = /[֐-ࣿיִ-﷿ﹰ-﻿]/;

function measure(root: HTMLElement): PrintLayout {
  const origin = root.getBoundingClientRect();
  const width = origin.width;
  const layout: PrintLayout = {
    width,
    height: Math.max(origin.height, root.scrollHeight),
    texts: [],
    rules: [],
    images: [],
  };

  const box = (r: DOMRect) => ({
    x: r.left - origin.left,
    y: r.top - origin.top,
    w: r.width,
    h: r.height,
  });

  /* Text: one run per line of each text node. */
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (!text.data.trim() || !text.parentElement) continue;
    const style = getComputedStyle(text.parentElement);
    if (style.visibility === 'hidden' || style.opacity === '0') continue;

    const size = parseFloat(style.fontSize) || 13;
    const bold = (parseInt(style.fontWeight, 10) || 400) >= 600;
    const centered = style.textAlign === 'center';

    for (const line of linesOf(text)) {
      const b = box(line.rect);
      if (b.w <= 0) continue;
      const middle = b.x + b.w / 2;
      const run: PrintText = {
        ...b,
        text: line.text,
        size,
        bold,
        rtl: RTL_CHAR.test(line.text) || (style.direction === 'rtl' && !/[A-Za-z0-9]/.test(line.text)),
        /* A centred title stays centred; anything else keeps to the paper
           edge it sits nearer, so a wider font never runs off the paper. */
        anchor: centered && Math.abs(middle - width / 2) < 6 ? 'center' : middle < width / 2 ? 'left' : 'right',
      };
      layout.texts.push(run);
    }
  }

  /* Rules: the dashed section breaks, the header underline, the total's line. */
  for (const element of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    const r = element.getBoundingClientRect();
    if (r.width <= 0) continue;
    const top = parseFloat(style.borderTopWidth);
    const bottom = parseFloat(style.borderBottomWidth);
    if (top > 0 && style.borderTopStyle !== 'none') {
      layout.rules.push({ x: r.left - origin.left, y: r.top - origin.top, w: r.width, dashed: style.borderTopStyle !== 'solid' });
    }
    if (bottom > 0 && style.borderBottomStyle !== 'none') {
      layout.rules.push({ x: r.left - origin.left, y: r.bottom - origin.top - bottom, w: r.width, dashed: style.borderBottomStyle !== 'solid' });
    }
  }

  /* The logo and the ZATCA QR, fetched and drawn by the app. */
  for (const image of Array.from(root.querySelectorAll('img'))) {
    const r = image.getBoundingClientRect();
    const src = image.currentSrc || image.src;
    if (r.width > 0 && r.height > 0 && src) {
      layout.images.push({ ...box(r), src, ...(image.hasAttribute('data-print-crisp') ? { crisp: true } : {}) });
    }
  }

  return layout;
}

/** A text node's lines, each with its text and box. Most nodes fit on one. */
function linesOf(node: Text): { text: string; rect: DOMRect }[] {
  const range = document.createRange();
  range.selectNodeContents(node);
  const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0);
  const whole = node.data.replace(/\s+/g, ' ').trim();
  if (rects.length <= 1) return rects.length ? [{ text: whole, rect: range.getBoundingClientRect() }] : [];

  /* Wrapped: measure word by word and group the words by the line they sit on. */
  const lines: { top: number; words: string[]; left: number; right: number; bottom: number }[] = [];
  const word = /\S+/g;
  for (let match = word.exec(node.data); match; match = word.exec(node.data)) {
    range.setStart(node, match.index);
    range.setEnd(node, match.index + match[0].length);
    const r = range.getBoundingClientRect();
    if (r.width <= 0) continue;
    let line = lines.find((l) => Math.abs(l.top - r.top) < r.height / 2);
    if (!line) {
      line = { top: r.top, words: [], left: r.left, right: r.right, bottom: r.bottom };
      lines.push(line);
    }
    line.words.push(match[0]);
    line.left = Math.min(line.left, r.left);
    line.right = Math.max(line.right, r.right);
    line.bottom = Math.max(line.bottom, r.bottom);
  }
  return lines.map((l) => ({
    text: l.words.join(' '),
    rect: new DOMRect(l.left, l.top, l.right - l.left, l.bottom - l.top),
  }));
}
