import { parseBlocks } from './core/blocks.js';
import { parseInline } from './core/inline.js';
import { collectToc } from './core/toc.js';
import { createFootnotes, scanDefinitions, finalizeFootnotes } from './core/footnotes.js';
import { DEFAULTS, normalizeOptions, normalizeInput } from './core/options.js';
import { renderHtml, renderInlines } from './render/html.js';
import { renderToc } from './render/toc.js';

export { DEFAULTS, normalizeOptions, normalizeInput, collectToc, renderToc };

function makeContext(options) {
    const ctx = {
        options,
        flags: { math: false, code: false, tables: false, callout: false, footnotes: false, task: false },
        errors: [],
        warnings: [],
        usedIds: Object.create(null),
        currentLine: 0,
        fn: null,
        inFootDef: false,
        warn(code, message, line) {
            ctx.warnings.push({ line: line || ctx.currentLine || 0, code, message });
        },
        error(code, message, line) {
            ctx.errors.push({ line: line || ctx.currentLine || 0, code, message });
        }
    };
    return ctx;
}

export function renderMarkdown(src, options) {
    const opts = normalizeOptions(options);
    const ctx = makeContext(opts);
    let text = normalizeInput(src);
    if (text.indexOf('\u0000') >= 0) {
        ctx.warn('control-char', '源文含控制字符 U+0000（已剔除）');
        text = text.replace(/\u0000/g, '');
    }
    let lines = text.split('\n');
    if (opts.footnotes) {
        ctx.fn = createFootnotes();
        lines = scanDefinitions(lines, ctx);
    }
    const blocks = parseBlocks(lines, ctx, 0);
    const toc = collectToc(blocks);
    renderToc(toc, ctx);
    let html = renderHtml(blocks, ctx);
    if (ctx.fn) { html = finalizeFootnotes(ctx, html); }
    return {
        html,
        toc,
        flags: ctx.flags,
        errors: ctx.errors,
        warnings: ctx.warnings,
        blocks
    };
}

export function renderInlineMarkdown(text, options) {
    const opts = normalizeOptions(options);
    const ctx = makeContext(opts);
    const inlines = parseInline(normalizeInput(text), ctx, 0);
    return renderInlines(inlines, ctx);
}
