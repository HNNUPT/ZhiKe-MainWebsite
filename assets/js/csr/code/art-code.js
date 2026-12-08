/* ============================================================
   CSR · 代码渲染器（assets/js/csr/code/art-code.js）
   职责：把 CSR-MD 输出的 <pre class="art-code" data-lang> 增强为
     - .art-code-block 外壳（直角边框 + 语言标签 + 复制按钮）
     - hljs 语法高亮（通过 assets/deps/loader.js 的 ZZKXS.deps.hljs()，失败则保持纯文本）
     - 明暗主题切换（vendor/hljs/styles/github*.min.css，跟随 data-theme）
   依赖：window.ZZKXS.deps（loader.js）；不依赖站点其它 JS。
   ============================================================ */

const HLJS_CSS = {
    light: new URL('../../../vendor/hljs/styles/github.min.css', import.meta.url).href,
    dark: new URL('../../../vendor/hljs/styles/github-dark.min.css', import.meta.url).href
};

/* 物理 / ML / 硬件仿真常用语言：在 common 构建之外按需加载独立模块。 */
const EXTRA_LANGS_BASE = new URL('../../../vendor/hljs/languages/', import.meta.url).href;
const EXTRA_LANG_FILES = {
    verilog: 'verilog.min.js',
    matlab: 'matlab.min.js',
    vhdl: 'vhdl.min.js',
    julia: 'julia.min.js',
    fortran: 'fortran.min.js',
    mathematica: 'mathematica.min.js',
    latex: 'latex.min.js',
    glsl: 'glsl.min.js',
    cuda: 'cuda.min.js'
};
const LANG_ALIASES = {
    octave: 'matlab',
    wolfram: 'mathematica',
    systemverilog: 'verilog'
};
const LANGUAGE_RE = /language-([a-z0-9_+-]+)/i;
const languagePromises = new Map();

function registerLanguageAliases() {
    const hljs = window.hljs;
    if (!hljs || typeof hljs.registerAliases !== 'function') { return; }
    Object.entries(LANG_ALIASES).forEach(([alias, target]) => {
        if (hljs.getLanguage(alias) || !hljs.getLanguage(target)) { return; }
        try {
            hljs.registerAliases([alias], { languageName: target });
        } catch (e) { /* 忽略重复注册 */ }
    });
}

function loadLanguageModule(lang) {
    const target = LANG_ALIASES[lang] || lang;
    const file = EXTRA_LANG_FILES[target];
    const hljs = window.hljs;
    if (!file || !hljs || typeof hljs.getLanguage !== 'function') { return Promise.resolve(true); }
    if (hljs.getLanguage(target)) { return Promise.resolve(true); }
    if (languagePromises.has(target)) { return languagePromises.get(target); }

    const promise = new Promise((resolve) => {
        const script = document.createElement('script');
        script.src = EXTRA_LANGS_BASE + file;
        script.async = true;
        script.onload = () => resolve(true);
        script.onerror = () => {
            languagePromises.delete(target);
            resolve(false);
        };
        document.head.appendChild(script);
    });
    languagePromises.set(target, promise);
    return promise;
}

async function loadLanguagesFor(codes) {
    const langs = new Set();
    codes.forEach((code) => {
        const m = LANGUAGE_RE.exec(code.className);
        if (m) { langs.add(m[1].toLowerCase()); }
    });
    await Promise.all(Array.from(langs, (lang) => loadLanguageModule(lang)));
    registerLanguageAliases();
}

const LANG_LABEL = {
    javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python',
    bash: 'Bash', shell: 'Shell', cpp: 'C++', csharp: 'C#', c: 'C',
    json: 'JSON', html: 'HTML', xml: 'XML', css: 'CSS', sql: 'SQL',
    java: 'Java', go: 'Go', rust: 'Rust', kotlin: 'Kotlin', swift: 'Swift',
    latex: 'LaTeX', markdown: 'Markdown', yaml: 'YAML', toml: 'TOML',
    diff: 'Diff', plaintext: 'Text', text: 'Text', ini: 'INI', dockerfile: 'Dockerfile',
    verilog: 'Verilog', systemverilog: 'SystemVerilog', vhdl: 'VHDL',
    matlab: 'MATLAB', octave: 'Octave', julia: 'Julia', r: 'R',
    fortran: 'Fortran', mathematica: 'Mathematica', wolfram: 'Wolfram',
    cuda: 'CUDA', glsl: 'GLSL'
};

function langLabel(lang) {
    if (!lang) { return 'TEXT'; }
    return LANG_LABEL[lang] || String(lang).toUpperCase();
}

function ensureThemeCss() {
    const wantDark = document.documentElement.getAttribute('data-theme') === 'dark';
    let link = document.getElementById('art-hljs-theme');
    if (!link) {
        link = document.createElement('link');
        link.id = 'art-hljs-theme';
        link.rel = 'stylesheet';
        document.head.appendChild(link);
    }
    const href = wantDark ? HLJS_CSS.dark : HLJS_CSS.light;
    if (link.getAttribute('href') !== href) { link.setAttribute('href', href); }
}

let themeObserver = null;
function watchTheme() {
    if (themeObserver) { return; }
    themeObserver = new MutationObserver(() => ensureThemeCss());
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

function buildBar(pre) {
    const lang = (pre.getAttribute('data-lang') || '').trim();
    const bar = document.createElement('div');
    bar.className = 'art-code-bar';

    const label = document.createElement('span');
    label.className = 'art-code-lang';
    label.dataset.lang = lang || 'text';
    label.textContent = langLabel(lang);
    bar.appendChild(label);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'art-code-copy';
    btn.textContent = '复制';
    btn.setAttribute('aria-label', '复制代码');
    btn.addEventListener('click', () => copyCode(pre, btn));
    bar.appendChild(btn);
    return bar;
}

async function copyCode(pre, btn) {
    const codeEl = pre.querySelector('code');
    const text = codeEl ? codeEl.textContent : pre.textContent;
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
        } else {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
        }
        btn.textContent = '已复制';
        btn.classList.add('is-done');
        setTimeout(() => { btn.textContent = '复制'; btn.classList.remove('is-done'); }, 1500);
    } catch (e) {
        btn.textContent = '复制失败';
        setTimeout(() => { btn.textContent = '复制'; }, 1500);
    }
}

async function highlightAll(codes) {
    try {
        const deps = window.ZZKXS && window.ZZKXS.deps;
        if (!deps || typeof deps.hljs !== 'function') { return; }
        const ok = await deps.hljs();
        if (!ok || !window.hljs || typeof window.hljs.highlightElement !== 'function') { return; }
        await loadLanguagesFor(codes);
        codes.forEach((code) => {
            if (code.getAttribute('data-art-hljs') === '1') { return; }
            const m = LANGUAGE_RE.exec(code.className);
            const lang = m ? m[1].toLowerCase() : '';
            if (lang && window.hljs.getLanguage && !window.hljs.getLanguage(lang)) { return; }
            try {
                window.hljs.highlightElement(code);
                code.setAttribute('data-art-hljs', '1');
            } catch (e) { /* 单块失败不影响其它 */ }
        });
    } catch (e) { /* 高亮失败保持纯文本 */ }
}

/**
 * 增强容器内所有代码块（幂等，可多次调用）。
 * @param {HTMLElement} container 文章正文容器
 */
export async function enhanceCode(container) {
    if (!container) { return; }
    ensureThemeCss();
    watchTheme();

    const pres = Array.from(container.querySelectorAll('pre.art-code'));
    if (!pres.length) { return; }

    const codes = [];
    pres.forEach((pre) => {
        let block = pre.closest('.art-code-block');
        if (!block) {
            block = document.createElement('div');
            block.className = 'art-code-block';
            pre.parentNode.insertBefore(block, pre);
            block.appendChild(pre);
            block.insertBefore(buildBar(pre), pre);
        }
        pre.classList.add('is-enhanced');
        const code = pre.querySelector('code');
        if (code) { codes.push(code); }
    });

    await highlightAll(codes);
}

export default enhanceCode;
