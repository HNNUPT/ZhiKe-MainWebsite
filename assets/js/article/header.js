import { $ } from './dom.js';
import { formatDate } from '../../../pages/article-ar/info.js';

export function readingMinutes(md) {
    const text = String(md || '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/[#>*_`|~$=\-\[\]()]/g, ' ');
    const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length;
    const latin = (text.match(/[A-Za-z0-9]+/g) || []).length;
    return Math.max(1, Math.ceil(cjk / 350 + latin / 180));
}

export function renderHeader(info) {
    const raw = info.raw || {};
    const series = raw.series ? String(raw.series) : '实验室';
    const no = raw.no ? 'L—' + raw.no : 'L——';
    const kind = raw.kind ? String(raw.kind) : 'READING';
    const date = formatDate(info.date) || '—';

    $('artSeries').textContent = 'HNPT · ' + series;
    $('artNo').textContent = no;
    $('artKind').textContent = kind;
    $('artDateTop').textContent = date;
    $('hnptCrumb').textContent = no;

    const topTitle = document.querySelector('.hnpt-topbar-title');
    if (topTitle) {
        topTitle.textContent = 'HNPT · ' + series;
    }

    const title = $('artTitle');
    title.textContent = info.title;
    title.removeAttribute('aria-busy');

    const titleEn = $('artTitleEn');
    const en = raw.titleEn ? String(raw.titleEn) : '';
    titleEn.textContent = en;
    titleEn.hidden = !en;

    const abstract = $('artAbstract');
    $('artSummary').textContent = info.summary || '';
    abstract.hidden = !info.summary;

    const tags = $('artTags');
    tags.textContent = '';
    info.tags.forEach((tag) => {
        const li = document.createElement('li');
        li.textContent = tag;
        tags.appendChild(li);
    });
    $('artKeywords').hidden = info.tags.length === 0;

    $('artAuthors').textContent = info.authors.map((p) => p.name).join('、') || '—';
    $('artMetaDate').textContent = date;
    $('artReading').textContent = '—';

    const editorsRow = $('artEditorsRow');
    editorsRow.hidden = info.editors.length === 0;
    $('artEditors').textContent = info.editors.map((p) => p.name).join('、');

    const licenseRow = $('artLicenseRow');
    licenseRow.hidden = !info.license;
    $('artLicense').textContent = info.license || '';

    $('artData').hidden = false;

    const demo = $('artDemo');
    if (info.draft) {
        demo.hidden = false;
        demo.textContent = 'DRAFT';
    } else if (raw.demo) {
        demo.hidden = false;
        demo.textContent = '样张 / SAMPLE';
    } else {
        demo.hidden = true;
    }

    const cover = $('artCover');
    const coverImg = $('artCoverImg');
    if (info.coverUrl) {
        coverImg.src = info.coverUrl;
        coverImg.alt = info.title;
        cover.hidden = false;
    } else {
        coverImg.removeAttribute('src');
        cover.hidden = true;
    }

    document.title = info.title + ' · HNPT · 致知科学社';
    const desc = document.querySelector('meta[name="description"]');
    if (desc) {
        desc.setAttribute('content', info.summary || 'HNPT 专栏 · 实验室');
    }

    if (info.draft && !document.querySelector('meta[name="robots"]')) {
        const meta = document.createElement('meta');
        meta.name = 'robots';
        meta.content = 'noindex';
        document.head.appendChild(meta);
    }
}

export function setReading(minutes) {
    const el = $('artReading');
    if (el) {
        el.textContent = '约 ' + minutes + ' 分钟';
    }
}
