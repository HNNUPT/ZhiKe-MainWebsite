import { renderInlines } from './html.js';

/**
 * 为 toc 项生成 HTML。
 * linkMode='none' 会把标题内链接展平，避免 TOC 的 <a> 内再嵌 <a>。
 */
export function renderToc(toc, ctx) {
    (toc || []).forEach((item) => {
        item.html = renderInlines(item.inlines || [], { ...ctx, linkMode: 'none' });
    });
    return toc;
}
