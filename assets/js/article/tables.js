import { $ } from './dom.js';

export function wrapTables() {
    document.querySelectorAll('#artBody table.art-table').forEach((table) => {
        if (table.parentElement && table.parentElement.classList.contains('hnpt-table-wrap')) {
            return;
        }
        const wrap = document.createElement('div');
        wrap.className = 'hnpt-table-wrap';
        table.parentNode.insertBefore(wrap, table);
        wrap.appendChild(table);

        const hint = document.createElement('p');
        hint.className = 'hnpt-table-hint';
        hint.textContent = '横向滑动查看完整表格 →';
        wrap.parentNode.insertBefore(hint, wrap.nextSibling);
    });
}
