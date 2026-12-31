/**
 * Small text helpers that replace regular expressions such as /\/+$/ and /^-+|-+$/g. Those patterns can take quadratic time on a long
 * run of the same character; these read the text once. The results are the same for every input.
 */

/** `value` without the `char` characters at its end. */
export function trimEndChar(value: string, char: string): string {
    let end = value.length;
    while (end > 0 && value[end - 1] === char) {
        end -= 1;
    }
    return value.slice(0, end);
}

/** `value` without the `char` characters at its start and at its end. */
export function trimChar(value: string, char: string): string {
    let start = 0;
    let end = value.length;
    while (start < end && value[start] === char) {
        start += 1;
    }
    while (end > start && value[end - 1] === char) {
        end -= 1;
    }
    return value.slice(start, end);
}
