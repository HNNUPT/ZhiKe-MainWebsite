/* HNPT article DOM / URL helpers. */
export const $ = (id) => document.getElementById(id);
export const LAB_HREF = './index.html#lab';
export const INDEX_URL = new URL('../../articles/index-hnpt.json', location.href).href;
export const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

export function getSlug() {
    const fromQuery = (new URLSearchParams(location.search).get('slug') || '').trim();
    if (fromQuery) {
        return fromQuery;
    }

    /* 兼容旧的 #<slug> 链接：升级为 ?slug=，避免与目录锚点冲突 */
    let legacy = location.hash.replace(/^#\/?/, '');
    if (!legacy) {
        return '';
    }
    try {
        legacy = decodeURIComponent(legacy);
    } catch (error) {
        /* 保留原文 */
    }
    legacy = legacy.trim();
    if (legacy && SLUG_RE.test(legacy)) {
        try {
            window.history.replaceState(
                null,
                '',
                location.pathname + '?slug=' + encodeURIComponent(legacy)
            );
        } catch (error) {
            /* 忽略 */
        }
        return legacy;
    }
    return '';
}

export async function fetchText(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) {
        throw new Error('article.md HTTP ' + res.status);
    }
    return res.text();
}

export function setStatus(text) {
    const status = $('artStatus');
    if (!status) {
        return;
    }
    if (text === 'loading') {
        status.hidden = false;
        status.innerHTML =
            '正在排版<span class="art-dots" aria-hidden="true"><i></i><i></i><i></i></span>';
        return;
    }
    status.textContent = text || '';
    status.hidden = !text;
}
