import { $ } from './dom.js';
import { state } from './state.js';

let tocSubId = 0;

function buildTocTree(toc) {
    const root = { level: 0, children: [] };
    const stack = [root];
    (Array.isArray(toc) ? toc : []).forEach((item) => {
        if (!item || !item.id || item.level < 2) {
            return;
        }
        while (stack.length > 1 && stack[stack.length - 1].level >= item.level) {
            stack.pop();
        }
        const node = { level: item.level, item, children: [] };
        stack[stack.length - 1].children.push(node);
        stack.push(node);
    });
    return root.children;
}

function renderTocList(nodes, prefix) {
    const ol = document.createElement('ol');
    nodes.forEach((node, index) => {
        const li = document.createElement('li');
        const row = document.createElement('div');
        row.className = 'hnpt-toc-row';

        const number = prefix
            ? prefix + '.' + (index + 1)
            : String(index + 1).padStart(2, '0');
        const link = document.createElement('a');
        link.href = '#' + node.item.id;

        const n = document.createElement('span');
        n.className = 'n';
        n.textContent = number;

        const text = document.createElement('span');
        text.className = 't';
        if (node.item.html) {
            /* TOC HTML comes from csr/md renderToc: math placeholders and
               inline formatting are preserved, links are already flattened. */
            text.innerHTML = node.item.html;
        } else {
            text.textContent = node.item.text || '未命名小节';
        }

        link.append(n, text);
        row.appendChild(link);

        if (node.children.length) {
            const childList = renderTocList(node.children, number);
            childList.hidden = true;
            childList.id = 'artTocSub-' + ++tocSubId;

            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'hnpt-toc-toggle';
            toggle.setAttribute('aria-expanded', 'false');
            toggle.setAttribute('aria-controls', childList.id);
            toggle.setAttribute(
                'aria-label',
                '展开「' + (node.item.text || '未命名小节') + '」的子目录'
            );
            toggle.innerHTML =
                '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m4.4 2.4 3.6 3.6-3.6 3.6"/></svg>';

            toggle.addEventListener('click', () => {
                const next = toggle.getAttribute('aria-expanded') !== 'true';
                toggle.setAttribute('aria-expanded', String(next));
                toggle.setAttribute(
                    'aria-label',
                    (next ? '收起「' : '展开「') +
                        (node.item.text || '未命名小节') +
                        '」的子目录'
                );
                childList.hidden = !next;
            });

            row.appendChild(toggle);
            li.append(row, childList);
        } else {
            li.appendChild(row);
        }
        ol.appendChild(li);
    });
    return ol;
}

export function setupToc(toc) {
    const nav = $('artToc');
    const list = $('artTocList');
    const layout = $('artLayout');
    if (!nav || !list) {
        return;
    }

    list.textContent = '';
    tocSubId = 0;
    const tree = buildTocTree(toc);

    if (tree.length < 2) {
        nav.hidden = true;
        if (layout) {
            layout.classList.add('is-single');
        }
        return;
    }

    const root = renderTocList(tree, '');
    list.replaceChildren(...Array.from(root.childNodes));

    nav.hidden = false;
    if (layout) {
        layout.classList.remove('is-single');
    }
    setupTocSpy();
    setupTocScrollbar();
    setupTocDrawer();
}

function setupTocSpy() {
    if (state.tocSpyCleanup) {
        state.tocSpyCleanup();
        state.tocSpyCleanup = null;
    }

    const links = Array.from(document.querySelectorAll('#artTocList a'));
    const headings = Array.from(document.querySelectorAll('#artBody h2[id]'));
    if (!links.length || !headings.length) {
        return;
    }

    const byId = new Map(
        links.map((link) => {
            let id = link.hash.slice(1);
            try {
                id = decodeURIComponent(id);
            } catch (error) {
                /* 保留原文 */
            }
            return [id, link];
        })
    );
    let frame = 0;

    function update() {
        frame = 0;
        const probe = 128;
        let current = null;
        headings.forEach((heading) => {
            if (heading.getBoundingClientRect().top <= probe) {
                current = heading;
            }
        });
        if (!current) {
            return;
        }
        links.forEach((link) => {
            if (link !== byId.get(current.id)) {
                link.removeAttribute('aria-current');
            }
        });
        const active = byId.get(current.id);
        if (active) {
            active.setAttribute('aria-current', 'true');
        }
    }

    function request() {
        if (!frame) {
            frame = window.requestAnimationFrame(update);
        }
    }

    window.addEventListener('scroll', request, { passive: true });
    window.addEventListener('resize', request, { passive: true });
    update();

    state.tocSpyCleanup = function () {
        window.removeEventListener('scroll', request);
        window.removeEventListener('resize', request);
        if (frame) {
            window.cancelAnimationFrame(frame);
            frame = 0;
        }
        links.forEach((link) => link.removeAttribute('aria-current'));
    };
}

/* ---------- 目录自定义滚动条：覆盖原生条，避免行宽变化 ---------- */
function setupTocScrollbar() {
    const scroll = $('artTocScroll');
    const bar = $('artTocBar');
    const thumb = $('artTocThumb');
    const list = $('artTocList');
    if (!scroll || !bar || !thumb) {
        return;
    }

    const update = () => {
        const sh = scroll.scrollHeight;
        const ch = scroll.clientHeight;
        const scrollable = sh > ch + 1;
        bar.classList.toggle('is-scrollable', scrollable);
        if (!scrollable) {
            return;
        }
        const h = Math.max(18, (ch * ch) / sh);
        const ratio = scroll.scrollTop / Math.max(1, sh - ch);
        thumb.style.height = h.toFixed(2) + 'px';
        thumb.style.transform = 'translateY(' + ((ch - h) * ratio).toFixed(2) + 'px)';
    };

    if (!state.tocScrollbarBound) {
        state.tocScrollbarBound = true;
        scroll.addEventListener('scroll', update, { passive: true });
        window.addEventListener('resize', update, { passive: true });
        list?.addEventListener('click', (event) => {
            if (event.target.closest('.hnpt-toc-toggle')) {
                window.requestAnimationFrame(update);
            }
        });
        if ('ResizeObserver' in window) {
            new ResizeObserver(() => window.requestAnimationFrame(update)).observe(list);
        }
    }
    window.requestAnimationFrame(update);
}

/* ---------- 移动端目录抽屉 ---------- */
function setTocDrawer(next, focus) {
    const nav = $('artToc');
    const fab = $('artTocFab');
    const overlay = $('artTocOverlay');
    if (!nav) {
        return;
    }

    const mobile = window.matchMedia('(max-width: 760px)').matches;
    if (!mobile) {
        state.tocDrawerOpen = false;
        nav.classList.remove('is-open');
        overlay?.classList.remove('is-open');
        document.body.classList.remove('is-toc-open');
        nav.removeAttribute('inert');
        nav.removeAttribute('aria-hidden');
        if (fab) {
            fab.setAttribute('aria-expanded', 'false');
            fab.hidden = nav.hidden;
        }
        return;
    }

    state.tocDrawerOpen = Boolean(next);
    nav.classList.toggle('is-open', state.tocDrawerOpen);
    overlay?.classList.toggle('is-open', state.tocDrawerOpen);
    document.body.classList.toggle('is-toc-open', state.tocDrawerOpen);
    if (fab) {
        fab.setAttribute('aria-expanded', String(state.tocDrawerOpen));
        fab.hidden = nav.hidden;
    }

    if (state.tocDrawerOpen) {
        nav.removeAttribute('inert');
        nav.removeAttribute('aria-hidden');
        if (focus) {
            const close = $('artTocClose');
            if (close) {
                close.focus();
            }
        }
    } else {
        nav.setAttribute('inert', '');
        nav.setAttribute('aria-hidden', 'true');
        if (focus && fab && !fab.hidden) {
            fab.focus();
        }
    }
}

export function closeTocDrawer(focus) {
    setTocDrawer(false, focus);
}

function setupTocDrawer() {
    const nav = $('artToc');
    const fab = $('artTocFab');
    const overlay = $('artTocOverlay');
    const close = $('artTocClose');
    if (!nav || !fab) {
        return;
    }

    fab.hidden = nav.hidden;
    if (!state.tocDrawerBound) {
        state.tocDrawerBound = true;
        fab.addEventListener('click', () => setTocDrawer(!state.tocDrawerOpen, true));
        overlay?.addEventListener('click', () => setTocDrawer(false, true));
        close?.addEventListener('click', () => setTocDrawer(false, true));
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && state.tocDrawerOpen) {
                setTocDrawer(false, true);
            }
        });
        $('artTocList')?.addEventListener('click', (event) => {
            if (state.tocDrawerOpen && event.target.closest('a')) {
                setTocDrawer(false, false);
            }
        });
        const mq = window.matchMedia('(max-width: 760px)');
        const sync = () => setTocDrawer(false, false);
        if (mq.addEventListener) {
            mq.addEventListener('change', sync);
        } else if (mq.addListener) {
            mq.addListener(sync);
        }
    }

    const mobile = window.matchMedia('(max-width: 760px)').matches;
    if (!mobile) {
        nav.classList.remove('is-open');
        overlay?.classList.remove('is-open');
        document.body.classList.remove('is-toc-open');
        nav.removeAttribute('inert');
        nav.removeAttribute('aria-hidden');
        fab.setAttribute('aria-expanded', 'false');
    } else if (!state.tocDrawerOpen) {
        nav.setAttribute('inert', '');
        nav.setAttribute('aria-hidden', 'true');
    }
}

export function setupProgress() {
    const bar = $('hnptProgress');
    if (!bar) {
        return;
    }

    let frame = 0;

    function update() {
        frame = 0;
        const root = document.documentElement;
        const max = root.scrollHeight - window.innerHeight;
        const ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
        bar.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
    }

    function request() {
        if (!frame) {
            frame = window.requestAnimationFrame(update);
        }
    }

    window.addEventListener('scroll', request, { passive: true });
    window.addEventListener('resize', request, { passive: true });
    update();
}
