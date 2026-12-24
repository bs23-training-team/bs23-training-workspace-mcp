/**
 * Email normalisation (E01).
 *
 * Every email that enters or is looked up by the identity module goes
 * through this one function, so `Name@Company.com ` and `name@company.com`
 * are always the same account.
 *
 * Pure function (no Nest, no database) so it is easy to unit test.
 */
export function normalizeEmail(raw: string): string {
    return raw.trim().toLowerCase();
}

const SPACE = /\s/;

/**
 * True for text shaped like an address: something, one "@", something, a dot with something on both sides, no spaces. It answers like
 * /^[^\s@]+@[^\s@]+\.[^\s@]+$/ for every input, but reads the text once: that pattern takes quadratic time on a long text with no
 * valid dot.
 */
export function isEmailFormat(value: string): boolean {
    if (SPACE.test(value)) {
        return false;
    }
    const at = value.indexOf('@');
    if (at < 1 || at !== value.lastIndexOf('@')) {
        return false;
    }
    const domain = value.slice(at + 1);
    const dot = domain.indexOf('.', 1);
    return dot !== -1 && dot <= domain.length - 2;
}
