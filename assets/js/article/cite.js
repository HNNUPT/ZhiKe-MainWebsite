import { $, setStatus } from './dom.js';
import { state } from './state.js';

export function setupCite(info, slug) {
    const raw = info.raw || {};
    const authors = info.authors.map((p) => p.name).join('、') || 'HNPT 栏目组';
    const year = (info.date || '').slice(0, 4) || String(new Date().getFullYear());
    const series = raw.series ? String(raw.series) : '实验室';
    const url =
        location.origin + location.pathname + '?slug=' + encodeURIComponent(slug);
    const prefix =
        authors + '. ' + info.title + '[EB/OL]. HNPT 专栏 · ' + series + ', ' + year + '. ';

    state.citationText = prefix + url + '.';

    const text = $('artCiteText');
    text.textContent = '';
    text.appendChild(document.createTextNode(prefix));

    const link = document.createElement('a');
    link.href = url;
    link.textContent = url;
    text.appendChild(link);
    text.appendChild(document.createTextNode('.'));
}

function fallbackCopy(text) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    area.style.top = '0';
    document.body.appendChild(area);
    area.select();

    let ok = false;
    try {
        ok = document.execCommand('copy');
    } catch (error) {
        ok = false;
    }
    area.remove();
    return ok;
}

export function setupCiteCopy() {
    const button = $('artCiteCopy');
    if (!button) {
        return;
    }

    button.addEventListener('click', async () => {
        if (!state.citationText) {
            return;
        }

        let ok = false;
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(state.citationText);
                ok = true;
            }
        } catch (error) {
            ok = false;
        }
        if (!ok) {
            ok = fallbackCopy(state.citationText);
        }

        if (ok) {
            button.textContent = '已复制';
            if (state.toast) {
                state.toast.show('引用已复制');
            }
            window.setTimeout(() => {
                button.textContent = '复制';
            }, 1600);
        } else {
            const text = $('artCiteText');
            if (text && window.getSelection) {
                const range = document.createRange();
                range.selectNodeContents(text);
                const selection = window.getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
            }
            if (state.toast) {
                state.toast.show('已选中引用，请按 Ctrl+C 复制');
            }
        }
    });
}
