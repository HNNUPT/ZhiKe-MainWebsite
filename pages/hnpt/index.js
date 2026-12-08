/* ============================================================
   HNPT 专栏 · 页面脚本
   ------------------------------------------------------------
   职责：
   - 渲染「实验室」篇目（数据 → 文章条目）
   - 渲染「往年风采」：族谱 / 往年成果两个 CSR 子版块
   - 族谱 / 成果的页签切换（含键盘方向键）
   - 主题切换（沿用主站 zzkxs-theme，跨页记忆）
   - 「内部资料」与占位文章的提示条
   - 入场动画（IntersectionObserver，降级为直接显示）

   设计约束：
   - 页面 HTML 只保留栏目总述与结构，具体条目一律在此渲染
   - 数据来源见 assets/js/hnpt/data.js，接入接口时只替换数据层
   ============================================================ */

import { labNotes, cohorts, results, archiveStats } from '../../assets/js/hnpt/data.js';
import { setupTheme, createToast, setupReveal } from '../../assets/js/hnpt/ui.js';

const $ = (selector, root = document) => root.querySelector(selector);

const ESCAPE_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};

const esc = (value) => String(value).replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch]);

/* ============================================================
   1. 实验室
   ============================================================ */
function renderLab() {
    const feature = labNotes.find((note) => note.featured) || labNotes[0];
    const rest = labNotes.filter((note) => note !== feature);
    const featureBox = $('#labFeature');
    const listBox = $('#labNotes');

    if (featureBox && feature) {
        featureBox.innerHTML = `
            <div class="hnpt-feature-meta">
                <span class="idx">L—${esc(feature.no)}</span>
                <span class="dot" aria-hidden="true"></span>
                <span>Guide</span>
                <span class="time">${esc(feature.read)}</span>
            </div>
            <h3>${esc(feature.title)}</h3>
            <p class="en-title">${esc(feature.en)}</p>
            <p class="abstract">${esc(feature.abstract)}</p>
            ${
                feature.outline
                    ? `<div class="hnpt-outline">
                        <p class="hnpt-outline-label">拆题路径 / Outline</p>
                        <ol>
                            ${feature.outline
                                .map(
                                    (step, index) => `<li>
                                <span class="n">${String(index + 1).padStart(2, '0')}</span>
                                <span class="t">${esc(step)}</span>
                            </li>`
                                )
                                .join('')}
                        </ol>
                    </div>`
                    : ''
            }
            <div class="hnpt-feature-foot">
                <div class="hnpt-tags">
                    ${feature.tags.map((tag) => `<span class="hnpt-tag">${esc(tag)}</span>`).join('')}
                </div>
                ${
                    feature.slug
                        ? `<a class="hnpt-textlink" href="./article.html?slug=${encodeURIComponent(feature.slug)}">阅读本文 →</a>`
                        : '<button class="hnpt-textlink" type="button" data-demo="article">阅读本文 →</button>'
                }
            </div>`;
    }

    if (listBox) {
        listBox.innerHTML = rest
            .map((note) => {
                const href = note.slug
                    ? './article.html?slug=' + encodeURIComponent(note.slug)
                    : '';
                const open = href
                    ? `<a class="hnpt-note" href="${esc(href)}">`
                    : '<button class="hnpt-note" type="button" data-demo="article">';
                const close = href ? '</a>' : '</button>';
                return `
            <li>
                ${open}
                    <span class="no">${esc(note.no)}</span>
                    <span>
                        <span class="title">${esc(note.title)}</span>
                        <span class="desc">${esc(note.abstract)}</span>
                        <span class="tagline">${esc(note.tags.join(' · '))} · ${esc(note.read)}</span>
                    </span>
                    <span class="go" aria-hidden="true">→</span>
                ${close}
            </li>`;
            })
            .join('');
    }

    const count = $('#labCount');
    if (count) {
        count.textContent = String(labNotes.length).padStart(2, '0') + ' NOTES';
    }
}

/* ============================================================
   2. 往年风采 · 族谱
   ============================================================ */
function renderLineage() {
    const wrap = $('#lineageWrap');
    if (!wrap) {
        return;
    }

    wrap.innerHTML = cohorts
        .map(
            (cohort) => `
        <article class="hnpt-cohort">
            <div class="hnpt-cohort-year">
                <span class="y">${esc(cohort.year)}</span>
                <span class="ord">${esc(cohort.ord)}</span>
                <span class="status">${esc(cohort.status)}</span>
            </div>
            <div>
                <p class="hnpt-cohort-note">${esc(cohort.note)}</p>
                <ul class="hnpt-members">
                    ${cohort.members
                        .map(
                            (member) => `
                        <li class="hnpt-member">
                            <span class="glyph" aria-hidden="true">${esc(member.glyph)}</span>
                            <span class="who">${esc(member.name)}</span>
                            <span class="role">${esc(member.role)}</span>
                            <span class="uid">${esc(member.uid)}</span>
                        </li>`
                        )
                        .join('')}
                </ul>
            </div>
        </article>`
        )
        .join('');

    const meta = $('#lineageMeta');
    if (meta) {
        const total = cohorts.reduce((sum, cohort) => sum + cohort.members.length, 0);
        meta.textContent = `${cohorts.length} COHORTS / ${total} MEMBERS`;
    }
}

/* ============================================================
   3. 往年风采 · 成果
   ============================================================ */
function renderResults() {
    const statsBox = $('#archiveStats');
    const listBox = $('#resultsWrap');

    if (statsBox) {
        statsBox.innerHTML = archiveStats
            .map(
                (stat) => `
            <div class="hnpt-stat">
                <span class="n">${esc(stat.n)}</span>
                <span class="l">${esc(stat.label)}</span>
            </div>`
            )
            .join('');
    }

    if (listBox) {
        listBox.innerHTML = results
            .map(
                (item) => `
            <article class="hnpt-result">
                <span class="year">${esc(item.year)}</span>
                <div>
                    <h4 class="event">${esc(item.event)}</h4>
                    <p class="note">${esc(item.note)}</p>
                </div>
                <span class="award">${esc(item.award)}</span>
                <span class="team">${esc(item.team)}</span>
            </article>`
            )
            .join('');
    }
}

/* ============================================================
   4. 页签
   ============================================================ */
function setupTabs() {
    const tabs = Array.from(document.querySelectorAll('.hnpt-tab'));
    if (!tabs.length) {
        return;
    }

    function select(tab, options = {}) {
        const { focus = false, syncHash = false } = options;

        tabs.forEach((item) => {
            const isOn = item === tab;
            item.setAttribute('aria-selected', String(isOn));
            item.tabIndex = isOn ? 0 : -1;

            const panel = document.getElementById(item.getAttribute('aria-controls'));
            if (panel) {
                panel.hidden = !isOn;
            }
        });

        if (focus) {
            tab.focus();
        }

        if (syncHash) {
            const id = tab.getAttribute('aria-controls');
            try {
                window.history.replaceState(null, '', '#' + id.replace('panel-', ''));
            } catch (error) {
                /* file:// 等环境忽略 */
            }
        }
    }

    tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => select(tab, { syncHash: true }));
        tab.addEventListener('keydown', (event) => {
            if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') {
                return;
            }
            event.preventDefault();
            const step = event.key === 'ArrowRight' ? 1 : -1;
            select(tabs[(index + step + tabs.length) % tabs.length], {
                focus: true,
                syncHash: true,
            });
        });
    });

    const fromHash = window.location.hash === '#results' ? tabs[1] : tabs[0];
    select(fromHash);
}

/* ============================================================
   5. 占位交互
   ============================================================ */
function setupDemoActions(toast) {
    document.addEventListener('click', (event) => {
        const demo = event.target.closest('[data-demo]');
        if (demo) {
            event.preventDefault();
            toast.show('文章页面建设中，敬请期待');
        }
    });

    const internal = $('#internalBtn');
    if (internal) {
        internal.addEventListener('click', () => toast.show('功能建设中，敬请期待'));
    }
}

/* ============================================================
   启动
   ============================================================ */
renderLab();
renderLineage();
renderResults();
setupTabs();
setupTheme();
setupDemoActions(createToast());
setupReveal();
