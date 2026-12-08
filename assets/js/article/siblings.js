import { $, INDEX_URL } from './dom.js';

async function fetchNeighbor(slug) {
    if (!slug) {
        return null;
    }
    try {
        const url = new URL('../../articles/' + slug + '/info.json', location.href).href;
        const res = await fetch(url, { cache: 'no-cache' });
        if (!res.ok) {
            return null;
        }
        return await res.json();
    } catch (error) {
        return null;
    }
}

function renderNeighbor(link, slug, info, label) {
    if (!link) {
        return;
    }
    if (!slug || !info) {
        link.hidden = true;
        return;
    }

    link.hidden = false;
    link.href = './article.html?slug=' + encodeURIComponent(slug);
    const span = link.querySelector('span');
    const title = link.querySelector('b');
    if (span) {
        span.textContent = label;
    }
    if (title) {
        title.textContent =
            (info.no ? 'L—' + info.no + ' · ' : '') + (info.title || slug);
    }
}

export async function setupSiblings(slug) {
    const nav = $('artPn');
    if (!nav) {
        return;
    }

    let data = null;
    try {
        const res = await fetch(INDEX_URL, { cache: 'no-cache' });
        if (!res.ok) {
            return;
        }
        data = await res.json();
    } catch (error) {
        return;
    }

    const list = Array.isArray(data && data.articles) ? data.articles : [];
    const index = list.indexOf(slug);
    if (index < 0) {
        return;
    }

    const prev = index > 0 ? list[index - 1] : '';
    const next = index < list.length - 1 ? list[index + 1] : '';
    if (!prev && !next) {
        return;
    }

    const [prevInfo, nextInfo] = await Promise.all([fetchNeighbor(prev), fetchNeighbor(next)]);

    renderNeighbor($('artPrev'), prev, prevInfo, '← 上一篇');
    renderNeighbor($('artNext'), next, nextInfo, '下一篇 →');

    if (!$('artPrev').hidden || !$('artNext').hidden) {
        nav.hidden = false;
    }
}
