export async function enhanceMath() {
    const els = Array.from(document.querySelectorAll('#artBody .art-math, #artTocList .art-math'));
    if (!els.length) {
        return 0;
    }

    try {
        const deps = window.ZZKXS && window.ZZKXS.deps;
        if (!deps || typeof deps.katex !== 'function') {
            return 0;
        }
        const ok = await Promise.race([
            deps.katex(),
            new Promise((resolve) => window.setTimeout(() => resolve(false), 2500))
        ]);
        if (!ok || !window.katex) {
            return 0;
        }

        els.forEach((el) => {
            try {
                window.katex.render(el.textContent, el, {
                    displayMode: el.getAttribute('data-display') === '1',
                    throwOnError: false,
                    strict: false
                });
            } catch (error) {
                /* 单条失败保留源码 */
            }
        });

        return document.querySelectorAll('#artBody .katex, #artTocList .katex').length;
    } catch (error) {
        return 0;
    }
}
