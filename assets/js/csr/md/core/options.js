/* CSR-MD core · public options and input normalization. */
export const DEFAULTS = {
    math: true,
    tables: true,
    headingIds: true,
    idPrefix: 'art-',
    footnotes: true,
    footnoteDisplay: 'end',
    calloutTitle: 'default',
    baseUrl: ''
};

export function normalizeOptions(options) {
    return Object.assign({}, DEFAULTS, options || {});
}

/** CRLF→LF、去 BOM、tab→4 空格 */
export function normalizeInput(src) {
    return String(src == null ? '' : src)
        .replace(/^\uFEFF/, '')
        .replace(/\r\n?/g, '\n')
        .replace(/\t/g, '    ');
}
