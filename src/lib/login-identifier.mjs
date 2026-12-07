export function normalizeLoginIdentifier(input) {
  if (typeof input !== "string") return null;
  const value = input.trim().normalize("NFKC");
  if (!value || value.length > 254 || /[%_]/.test(value)) return null;

  if (value.includes("@")) {
    return { kind: "email", value: value.toLowerCase() };
  }

  if (/^[0-9.\-/\s]+$/.test(value)) {
    const digits = value.replace(/\D/g, "");
    if (digits.length === 11) return { kind: "cpf", value: digits };
  }

  return { kind: "username", value: value.toLowerCase() };
}
