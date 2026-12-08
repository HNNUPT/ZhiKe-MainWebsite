/* ============================================================
   HNPT 专栏 · 共享 UI
   ------------------------------------------------------------
   首页（pages/hnpt/index.js）与阅读页（pages/hnpt/article.js）共用：
   - 主题切换（沿用主站 zzkxs-theme）
   - 提示条（HNPT 自己的方格样式）
   - 入场动画（IntersectionObserver，降级为直接显示）
   ============================================================ */

const THEME_KEY = 'zzkxs-theme';

/** 绑定主题按钮；返回当前主题的同步函数 */
export function setupTheme(buttonId = 'hnptTheme') {
    const root = document.documentElement;
    const button = document.getElementById(buttonId);
    if (!button) {
        return function () { };
    }

    function sync() {
        const dark = root.getAttribute('data-theme') === 'dark';
        button.setAttribute('aria-pressed', String(dark));
        button.setAttribute('aria-label', dark ? '切换至浅色模式' : '切换至深色模式');
    }

    button.addEventListener('click', () => {
        const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        root.setAttribute('data-theme', next);
        try {
            localStorage.setItem(THEME_KEY, next);
        } catch (error) {
            /* 隐私模式忽略 */
        }
        sync();
    });

    sync();
    return sync;
}

/** 取提示条；页面没有就补一个，避免调用方关心 DOM 是否存在 */
export function createToast(toastId = 'hnptToast') {
    let toast = document.getElementById(toastId);

    if (!toast) {
        toast = document.createElement('div');
        toast.id = toastId;
        toast.className = 'hnpt-toast';
        toast.setAttribute('role', 'status');
        toast.setAttribute('aria-live', 'polite');
        document.body.appendChild(toast);
    }

    let timer = 0;

    return {
        show(message, duration = 2400) {
            toast.textContent = message;
            toast.classList.add('is-on');
            window.clearTimeout(timer);
            timer = window.setTimeout(() => toast.classList.remove('is-on'), duration);
        },
        hide() {
            window.clearTimeout(timer);
            toast.classList.remove('is-on');
        }
    };
}

/** 入场动画；尊重 reduced-motion，无 IO 时直接显示 */
export function setupReveal(selector = '[data-reveal]') {
    const items = document.querySelectorAll(selector);
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!('IntersectionObserver' in window) || reduced) {
        items.forEach((item) => item.classList.add('is-in'));
        return;
    }

    const observer = new IntersectionObserver(
        (entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('is-in');
                    observer.unobserve(entry.target);
                }
            });
        },
        { threshold: 0.12, rootMargin: '0px 0px -8% 0px' }
    );

    items.forEach((item) => observer.observe(item));
}
