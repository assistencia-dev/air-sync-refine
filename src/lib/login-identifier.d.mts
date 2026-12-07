export type LoginIdentifierKind = "email" | "cpf" | "username";
export type NormalizedLoginIdentifier = { kind: LoginIdentifierKind; value: string };
export function normalizeLoginIdentifier(input: unknown): NormalizedLoginIdentifier | null;
