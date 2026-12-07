export const DBS_CONTROL_ADMIN_ROLES = ["SUPER_ADMIN", "ADMIN_OPERACIONAL"] as const;

export const DBS_CONTROL_ALLOWED_ROLES = [
  ...DBS_CONTROL_ADMIN_ROLES,
  "COLABORADOR",
] as const;

export type DbsControlRole = (typeof DBS_CONTROL_ALLOWED_ROLES)[number];

export function isDbsControlAdminRole(role: string): role is (typeof DBS_CONTROL_ADMIN_ROLES)[number] {
  return DBS_CONTROL_ADMIN_ROLES.includes(role as (typeof DBS_CONTROL_ADMIN_ROLES)[number]);
}

export function isDbsControlRoleAllowed(role: string): role is DbsControlRole {
  return isDbsControlAdminRole(role) || role === "COLABORADOR";
}
