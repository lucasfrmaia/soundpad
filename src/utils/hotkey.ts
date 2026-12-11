export type HotkeyCaptureResult =
  | { status: "ignore" }
  | { status: "cancel" }
  | { status: "needs_modifier"; key: string }
  | { status: "unsupported" }
  | { status: "ok"; combo: string };

const MODIFIER_CODES = new Set([
  "ControlLeft",
  "ControlRight",
  "ShiftLeft",
  "ShiftRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
  "OSLeft",
  "OSRight",
]);

const STANDALONE_ALLOWED_KEYS = new Set([
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
  "F13",
  "F14",
  "F15",
  "F16",
  "F17",
  "F18",
  "F19",
  "F20",
  "F21",
  "F22",
  "F23",
  "F24",
  "Numpad0",
  "Numpad1",
  "Numpad2",
  "Numpad3",
  "Numpad4",
  "Numpad5",
  "Numpad6",
  "Numpad7",
  "Numpad8",
  "Numpad9",
  "NumpadAdd",
  "NumpadSubtract",
  "NumpadMultiply",
  "NumpadDivide",
  "NumpadDecimal",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Pause",
  "ScrollLock",
  "PrintScreen",
]);

const OTHER_SUPPORTED_CODES = new Set([
  "Space",
  "Tab",
  "Delete",
  "Backspace",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Minus",
  "Equal",
  "BracketLeft",
  "BracketRight",
  "Backslash",
  "Semicolon",
  "Quote",
  "Comma",
  "Period",
  "Slash",
  "Backquote",
]);

/**
 * Maps a browser KeyboardEvent.code into a canonical `global-hotkey`-compatible key name.
 * Using `event.code` instead of `event.key` guarantees reliable capture on ABNT2/non-US
 * layouts and distinguishes Numpad keys from top-row digits.
 */
function mapCodeToCanonicalKey(code: string): string | null {
  if (/^Key([A-Z])$/.test(code)) {
    return code.slice(3);
  }
  if (/^Digit([0-9])$/.test(code)) {
    return code.slice(5);
  }
  if (STANDALONE_ALLOWED_KEYS.has(code) || OTHER_SUPPORTED_CODES.has(code)) {
    return code;
  }
  return null;
}

export function captureHotkeyFromEvent(e: KeyboardEvent): HotkeyCaptureResult {
  if (e.code === "Escape" || e.key === "Escape") {
    return { status: "cancel" };
  }
  if (
    MODIFIER_CODES.has(e.code) ||
    ["Control", "Shift", "Alt", "Meta", "AltGraph"].includes(e.key)
  ) {
    return { status: "ignore" };
  }

  const canonicalKey = mapCodeToCanonicalKey(e.code);
  if (!canonicalKey) {
    return { status: "unsupported" };
  }

  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");

  if (mods.length === 0 && !STANDALONE_ALLOWED_KEYS.has(canonicalKey)) {
    return { status: "needs_modifier", key: formatHotkeyToken(canonicalKey) };
  }

  return {
    status: "ok",
    combo: [...mods, canonicalKey].join("+"),
  };
}

export function normalizeHotkey(combo: string | null | undefined): string {
  return (combo || "").trim().toLowerCase();
}

const PRETTY_LABELS: Record<string, string> = {
  NumpadAdd: "Num +",
  NumpadSubtract: "Num -",
  NumpadMultiply: "Num *",
  NumpadDivide: "Num /",
  NumpadDecimal: "Num .",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Space: "Space",
  Delete: "Del",
  Insert: "Ins",
  PageUp: "PgUp",
  PageDown: "PgDn",
  PrintScreen: "PrtSc",
  ScrollLock: "ScrLk",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
};

export function formatHotkeyToken(token: string): string {
  const trimmed = token.trim();
  if (/^Numpad([0-9])$/.test(trimmed)) {
    return `Num ${trimmed.slice(6)}`;
  }
  return PRETTY_LABELS[trimmed] || trimmed;
}

export function formatHotkeyTokens(combo: string): string[] {
  return combo
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean)
    .map(formatHotkeyToken);
}

export function formatHotkeyCompact(combo: string): string {
  return formatHotkeyTokens(combo).join("+");
}

/**
 * Matches a KeyboardEvent against a canonical combo string (used only in non-Tauri web preview).
 */
export function matchesKeyboardEventCombo(
  e: KeyboardEvent,
  combo: string
): boolean {
  const captured = captureHotkeyFromEvent(e);
  if (captured.status !== "ok") return false;
  return normalizeHotkey(captured.combo) === normalizeHotkey(combo);
}
