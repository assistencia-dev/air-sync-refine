export const DBS_CONTROL_ALLOWED_ROLES = Object.freeze(["SUPER_ADMIN", "ADMIN_OPERACIONAL", "COLABORADOR"]);
export const DBS_CONTROL_ADMIN_ROLES = Object.freeze(["SUPER_ADMIN", "ADMIN_OPERACIONAL"]);

export function isDbsControlAdminRole(role) {
  return DBS_CONTROL_ADMIN_ROLES.includes(String(role || ""));
}

export function assertDbsControlRoleAllowed(role) {
  if (!DBS_CONTROL_ALLOWED_ROLES.includes(String(role || ""))) {
    throw new Error("Acesso ao DBS CONTROL não autorizado.");
  }
}
