// Injection tokens of the themes module, internal to it.

/** The module's `ThemeUseCases`. */
export const THEME_USE_CASES = Symbol('THEME_USE_CASES');

/** The module's `PreviewSessions`. */
export const PREVIEW_SESSIONS = Symbol('PREVIEW_SESSIONS');

/** Who has a theme open in the editor: the module's `ThemePresence`. */
export const THEME_PRESENCE_STORE = Symbol('THEME_PRESENCE_STORE');
