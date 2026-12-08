import { $ } from './dom.js';

export async function enhanceCode() {
    const mod = await import('../csr/code/art-code.js');
    await mod.enhanceCode($('artBody'));
}
