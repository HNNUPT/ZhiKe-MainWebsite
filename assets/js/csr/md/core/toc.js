import { inlinesToText } from './utils.js';

/** 从 BlockToken 树收集目录；保留 inlines 供 renderer 生成 TOC HTML。 */
export function collectToc(blocks) {
    const toc = [];
    const walk = (list) => {
        (list || []).forEach((b) => {
            if (b.type === 'heading') {
                toc.push({
                    level: b.level,
                    id: b.id,
                    text: inlinesToText(b.inlines),
                    inlines: b.inlines
                });
            } else if (b.type === 'blockquote' || b.type === 'callout') {
                walk(b.blocks);
            } else if (b.type === 'list') {
                (b.items || []).forEach((it) => walk(it.blocks));
            }
        });
    };
    walk(blocks);
    return toc;
}
