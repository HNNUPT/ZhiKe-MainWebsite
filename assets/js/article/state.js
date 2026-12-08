/* Shared mutable state for the HNPT reader. */
export const state = {
    generation: 0,
    tocSpyCleanup: null,
    tocScrollbarBound: false,
    tocDrawerBound: false,
    tocDrawerOpen: false,
    lightboxPromise: null,
    citationText: '',
    toast: null
};
