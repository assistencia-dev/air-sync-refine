export type LoginIdentifierKind = "email" | "username" | "cpf";

export type ParsedLoginIdentifier = {
  kind: LoginIdentifierKind;
  value: string;
};

/**
 * Accepts literal e-mail, username or CPF identifiers. The parser deliberately
 * allows common username characters such as dots and underscores; database
 * LIKE patterns are escaped before fallback lookups.
 */
export function parseLoginIdentifier(input: string): ParsedLoginIdentifier | null {
  const raw = typeof input === "string" ? input.trim() : "";
  const hasControlCharacter = [...raw].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 0x1f || code === 0x7f;
  });
  if (raw.length < 3 || raw.length > 320 || hasControlCharacter) return null;

  if (raw.includes("@")) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(raw)) return null;
    return { kind: "email", value: raw.toLocaleLowerCase("en-US") };
  }

  const digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && /^[\d.\-\s]+$/u.test(raw)) {
    return { kind: "cpf", value: digits };
  }

  if (/\s/u.test(raw)) return null;
  return { kind: "username", value: raw.toLocaleLowerCase("en-US") };
}

/** Escapes PostgreSQL LIKE metacharacters so ilike() remains an exact lookup. */
export function escapePostgrestLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (character) => "\\" + character);
}

export const INVALID_LOGIN_MESSAGE = "Usuário ou senha inválidos.";
