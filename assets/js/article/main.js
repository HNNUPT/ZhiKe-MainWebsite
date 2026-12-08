import { state } from './state.js';
import { $, LAB_HREF, SLUG_RE, fetchText, getSlug, setStatus } from './dom.js';
import { renderHeader, readingMinutes, setReading } from './header.js';
import { enhanceCallouts } from './callouts.js';
import { setupToc, closeTocDrawer, setupProgress } from './toc.js';
import { enhanceMath } from './math.js';
import { bindLightboxLazy } from './lightbox.js';
import { wrapTables } from './tables.js';
import { enhanceCode } from './code.js';
import { setupCite, setupCiteCopy } from './cite.js';
import { setupSiblings } from './siblings.js';
import { renderMarkdown } from '../csr/md/renderer.js';
import { loadInfo } from '../../../pages/article-ar/info.js';
import { setupTheme, createToast } from '../hnpt/ui.js';

function resetView() {
    if (state.tocSpyCleanup) {
        state.tocSpyCleanup();
        state.tocSpyCleanup = null;
    }
    closeTocDrawer(false);
    const tocFab = $('artTocFab');
    if (tocFab) {
        tocFab.hidden = true;
    }
    if (window.ZZKXS && window.ZZKXS.lightbox) {
        try {
            window.ZZKXS.lightbox.close();
        } catch (error) {
            /* 忽略 */
        }
    }

    state.citationText = '';

    const title = $('artTitle');
    title.textContent = '正在排版…';
    title.setAttribute('aria-busy', 'true');

    $('artTitleEn').textContent = '';
    $('artTitleEn').hidden = true;
    $('artSummary').textContent = '';
    $('artAbstract').hidden = true;
    $('artTags').textContent = '';
    $('artKeywords').hidden = true;

    $('artSeries').textContent = 'HNPT · 实验室';
    $('artNo').textContent = 'L——';
    $('artKind').textContent = 'READING';
    $('artDateTop').textContent = '—';
    $('hnptCrumb').textContent = 'READING';
    $('artDemo').hidden = true;

    $('artAuthors').textContent = '—';
    $('artMetaDate').textContent = '—';
    $('artReading').textContent = '—';
    $('artEditorsRow').hidden = true;
    $('artLicenseRow').hidden = true;
    $('artData').hidden = false;

    $('artCover').hidden = true;
    $('artCoverImg').removeAttribute('src');

    $('artBody').textContent = '';
    $('artError').hidden = true;
    $('artError').textContent = '';
    $('artToc').hidden = true;
    $('artTocList').textContent = '';
    $('artEnd').hidden = true;
    $('artPn').hidden = true;
    $('artCiteText').textContent = '';
    $('artCiteCopy').textContent = '复制';

    const page = $('artPage');
    page.dataset.rendered = 'false';
    page.removeAttribute('data-katex');
    page.removeAttribute('data-errors');
    page.removeAttribute('data-warnings');

    const layout = $('artLayout');
    if (layout) {
        layout.classList.remove('is-single');
    }

    const topTitle = document.querySelector('.hnpt-topbar-title');
    if (topTitle) {
        topTitle.textContent = 'HNPT · 实验室';
    }

    const bar = $('hnptProgress');
    if (bar) {
        bar.style.transform = 'scaleX(0)';
    }

    document.documentElement.removeAttribute('data-article-rendered');
    document.title = '阅读 · HNPT 专栏';
    window.scrollTo(0, 0);
    setStatus('loading');
}

function showError(error, slug) {
    setStatus('');

    if (state.tocSpyCleanup) {
        state.tocSpyCleanup();
        state.tocSpyCleanup = null;
    }

    const title = $('artTitle');
    title.textContent = '文章没有找到';
    title.removeAttribute('aria-busy');

    $('artTitleEn').hidden = true;
    $('artAbstract').hidden = true;
    $('artKeywords').hidden = true;
    $('artData').hidden = true;
    $('artCover').hidden = true;
    $('artDemo').hidden = true;
    $('artToc').hidden = true;
    $('artEnd').hidden = true;
    $('artPn').hidden = true;
    $('hnptCrumb').textContent = '404';

    const box = $('artError');
    box.textContent = '';
    box.hidden = false;

    const message = document.createElement('p');
    message.textContent =
        '无法载入这篇文章' +
        (slug ? '（' + slug + '）' : '') +
        '：' +
        (error && error.message ? error.message : String(error));
    box.appendChild(message);

    const back = document.createElement('a');
    back.href = LAB_HREF;
    back.className = 'hnpt-textlink';
    back.textContent = '← 返回实验室';
    box.appendChild(back);

    document.title = '文章未找到 · HNPT';
    const page = $('artPage');
    page.dataset.rendered = 'false';
}

/* ============================================================
   7. 主流程
   ============================================================ */
async function renderArticle() {
    const slug = getSlug();
    if (!slug) {
        location.replace(LAB_HREF);
        return;
    }

    const gen = ++state.generation;
    resetView();

    if (!SLUG_RE.test(slug)) {
        showError(new Error('非法文章地址'), slug);
        return;
    }

    const bundle = new URL('../../articles/' + slug + '/', location.href).href;
    const infoPromise = loadInfo(bundle);
    const mdPromise = fetchText(bundle + 'article.md');

    try {
        const info = await infoPromise;
        if (gen !== state.generation) {
            return;
        }

        renderHeader(info);

        const md = await mdPromise;
        if (gen !== state.generation) {
            return;
        }

        const minutes =
            Number.isFinite(Number(info.raw && info.raw.reading)) &&
            Number(info.raw.reading) > 0
                ? Math.round(Number(info.raw.reading))
                : readingMinutes(md);
        setReading(minutes);

        const out = renderMarkdown(md, { baseUrl: bundle, idPrefix: 'art-' });
        if (gen !== state.generation) {
            return;
        }

        $('artBody').innerHTML = out.html;
        enhanceCallouts();
        $('artError').hidden = true;
        setStatus('');
        wrapTables();

        setupToc(out.toc);
        bindLightboxLazy();
        setupCite(info, slug);
        $('artEnd').hidden = false;

        if (location.hash) {
            let hashId = location.hash.slice(1);
            try {
                hashId = decodeURIComponent(hashId);
            } catch (error) {
                /* 保留原文 */
            }
            const target = document.getElementById(hashId);
            if (target) {
                window.requestAnimationFrame(() => target.scrollIntoView());
            }
        }

        let katexCount = 0;
        if (out.flags.math) {
            katexCount = await enhanceMath();
        }
        if (gen !== state.generation) {
            return;
        }

        if (out.flags.code) {
            try {
                await enhanceCode();
            } catch (error) {
                /* 代码高亮失败不影响阅读 */
            }
        }
        if (gen !== state.generation) {
            return;
        }

        const page = $('artPage');
        page.dataset.rendered = 'true';
        page.setAttribute('data-katex', String(katexCount));
        page.setAttribute('data-errors', String(out.errors.length));
        page.setAttribute('data-warnings', String(out.warnings.length));
        document.documentElement.setAttribute('data-article-rendered', '1');

        window.ZZKXS = window.ZZKXS || {};
        window.ZZKXS.articleState = {
            slug,
            title: info.title,
            flags: out.flags,
            errors: out.errors,
            warnings: out.warnings,
            katex: katexCount,
            rendered: true
        };

        if (out.warnings.length) {
            console.info('[hnpt-article] warnings', out.warnings);
        }
        if (out.errors.length) {
            console.warn('[hnpt-article] errors', out.errors);
        }

        setupSiblings(slug);
    } catch (error) {
        if (gen !== state.generation) {
            return;
        }
        console.error('[hnpt-article]', error);
        showError(error, slug);
    }
}

/* ============================================================
   8. 启动
   ============================================================ */
function init() {
    setupTheme();
    state.toast = createToast();
    setupProgress();
    setupCiteCopy();
    renderArticle();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
    init();
}
