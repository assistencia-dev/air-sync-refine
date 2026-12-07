export const DBS_CONTROL_ALLOWED_ROLES: readonly string[];
export const DBS_CONTROL_ADMIN_ROLES: readonly string[];
export function isDbsControlAdminRole(role: unknown): boolean;
export function assertDbsControlRoleAllowed(role: unknown): void;
