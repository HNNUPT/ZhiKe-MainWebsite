import { $ } from './dom.js';
import { state } from './state.js';

function ensureLightbox() {
    if (!state.lightboxPromise) {
        state.lightboxPromise = import('../../assets/js/csr/article/lightbox.js')
            .then((mod) => {
                const api = mod.enhanceLightbox($('artBody'));
                window.ZZKXS = window.ZZKXS || {};
                window.ZZKXS.lightbox = api;
                return api;
            })
            .catch((error) => {
                state.lightboxPromise = null;
                throw error;
            });
    }
    return state.lightboxPromise;
}

export function bindLightboxLazy() {
    const body = $('artBody');
    if (!body || body._lbLazyBound) {
        return;
    }
    body._lbLazyBound = true;
    body.addEventListener('click', (event) => {
        const img = event.target.closest ? event.target.closest('img.art-img') : null;
        if (!img || !body.contains(img)) {
            return;
        }
        event.preventDefault();
        const images = Array.from(body.querySelectorAll('img.art-img'));
        const index = images.indexOf(img);
        ensureLightbox()
            .then((api) => {
                api.open(index < 0 ? 0 : index);
                const brand = document.querySelector('.art-lb-brand');
                if (brand) {
                    brand.textContent = 'HNPT · 图集';
                }
            })
            .catch(() => { });
    });
}
