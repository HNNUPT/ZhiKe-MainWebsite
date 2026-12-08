const CALLOUT_ICON_PATHS = {
    note: '<path d="M6 4.5h12v15H6z"/><path d="M9 8.5h6M9 12h6M9 15.5h4"/>',
    tip: '<path d="M9.5 18h5"/><path d="M10.5 21h3"/><path d="M8.6 14.6a6 6 0 1 1 6.8 0c-.8.6-1.2 1.4-1.2 2.4h-4.4c0-1-.4-1.8-1.2-2.4Z"/>',
    important:
        '<circle cx="12" cy="12" r="8.4"/><path d="M12 7.6v5.6"/><path d="M12 16.6h.01"/>',
    warning:
        '<path d="M12 3.6 21 20H3Z"/><path d="M12 9v5"/><path d="M12 17h.01"/>',
    caution:
        '<path d="M8.3 3.6h7.4l4.7 4.7v7.4l-4.7 4.7H8.3l-4.7-4.7V8.3Z"/><path d="M12 8v5"/><path d="M12 16.4h.01"/>',
    info: '<circle cx="12" cy="12" r="8.4"/><path d="M12 11v5.2"/><path d="M12 7.9h.01"/>',
    success:
        '<circle cx="12" cy="12" r="8.4"/><path d="m8.5 12 2.4 2.4 4.6-5"/>',
    question:
        '<circle cx="12" cy="12" r="8.4"/><path d="M9.7 9.2a2.5 2.5 0 1 1 3.7 2.2c-.9.5-1.4 1.1-1.4 2.1"/><path d="M12 16.6h.01"/>',
    example:
        '<path d="M9.2 3.5h5.6"/><path d="M10.2 3.5v5.7l-5 9a2 2 0 0 0 1.8 3h10a2 2 0 0 0 1.8-3l-5-9V3.5"/><path d="M7.3 15.5h9.4"/>',
    quote: '<path d="M9.5 7H5.2v4.8h4.1c0 2-1 3.2-3 4.1"/><path d="M19.2 7h-4.3v4.8h4.1c0 2-1 3.2-3 4.1"/>',
    abstract:
        '<path d="M6 3.5h9l3.2 3.2v13.8H6z"/><path d="M15 3.5v3.4h3.2"/><path d="M9 11h6M9 14.2h6M9 17.4h4"/>',
    todo: '<path d="M5 5.5h3v3H5zM5 12.5h3v3H5z"/><path d="M11 7h8M11 14h8"/>',
    danger: '<path d="M13 2.5 4.8 13H11l-1 8.5L19.2 10H13Z"/>',
    failure:
        '<circle cx="12" cy="12" r="8.4"/><path d="m9 9 6 6M15 9l-6 6"/>',
    bug: '<path d="M9 7.5a3 3 0 0 1 6 0"/><rect x="7" y="9.5" width="10" height="9.5" rx="5"/><path d="M3.8 12.5h3.2M17 12.5h3.2M5.2 7.2 7.6 9.4M18.8 7.2l-2.4 2.2M5.2 18.2l2.4-2.2M18.8 18.2l-2.4-2.2"/>',
    debug: '<rect x="3.6" y="5" width="16.8" height="14" rx="2"/><path d="m7.5 9 3 3-3 3M13 15h4"/>',
};

function calloutIcon(type) {
    const body = CALLOUT_ICON_PATHS[type] || CALLOUT_ICON_PATHS.note;
    return (
        '<svg class="hnpt-callout-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">' +
        body +
        '</svg>'
    );
}

export function enhanceCallouts() {
    document.querySelectorAll('#artBody .art-callout').forEach((callout) => {
        const title = callout.querySelector('.art-callout-title');
        if (!title || title.querySelector('.hnpt-callout-icon')) {
            return;
        }
        title.insertAdjacentHTML(
            'afterbegin',
            calloutIcon(callout.getAttribute('data-callout') || 'note')
        );
    });
}
