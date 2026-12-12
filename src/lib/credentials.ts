// Shared by the browser forms, the server and the reset-password CLI, so keep it free of imports.
export const PASSWORD_MIN_LENGTH = 12
export const PASSWORD_MAX_LENGTH = 128

/** Unanchored, for the HTML `pattern` attribute, which anchors it itself. */
export const USERNAME_RULE = '[A-Za-z0-9_.]{3,30}'
export const USERNAME_PATTERN = new RegExp(`^${USERNAME_RULE}$`)
