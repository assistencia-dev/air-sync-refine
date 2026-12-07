export type LoginIdentifierKind = "email" | "username" | "cpf";

export type ParsedLoginIdentifier = {
  kind: LoginIdentifierKind;
  value: string;
};

/**
 * Accepts literal login identifiers only. PostgREST pattern metacharacters
 * are rejected before any database lookup; CPF is always exactly 11 digits.
 */
export function parseLoginIdentifier(input: string): ParsedLoginIdentifier | null {
  const raw = typeof input === "string" ? input.trim() : "";
  if (raw.length < 3 || raw.length > 320 || /[%_]/.test(raw)) return null;

  if (raw.includes("@")) {
    if (!/^[^s@]+@[^s@]+.[^s@]+$/.test(raw)) return null;
    return { kind: "email", value: raw.toLocaleLowerCase("en-US") };
  }

  const digits = raw.replace(/D/g, "");
  if (digits.length === 11 && /^[d.-s]+$/.test(raw)) {
    return { kind: "cpf", value: digits };
  }

  if (/s/.test(raw)) return null;
  return { kind: "username", value: raw.toLocaleLowerCase("en-US") };
}

export const INVALID_LOGIN_MESSAGE = "Usuário ou senha inválidos.";
