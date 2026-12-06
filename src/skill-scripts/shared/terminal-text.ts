/** C0 except tab and newline, DEL, and C1: without ESC and CSI/OSC, escapes are inert. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/**
 * Workspace and profile strings are untrusted; raw escapes can rewrite the
 * screen or set the clipboard. JSON output needs none: `JSON.stringify` escapes them.
 */
export const toTerminalText = (text: string): string => text.replace(CONTROL_CHARACTERS, '');
