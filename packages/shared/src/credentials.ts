/**
 * The configuration's credentials, in one place. The API keeps them write-only
 * (accepted on a write, never returned by a read: apps/api/src/data/secrets.ts)
 * and the audit trail records them as changed, never with their value
 * (audit.ts). Both read these lists, so a credential added here is protected
 * by both — and one added anywhere else is protected by neither.
 *
 * Every payment provider setting is treated as a credential by the audit
 * trail, whatever its PSP definition says, so those aren't listed here.
 */
export const SECRET_FIELDS = ["pspKey", "pspSecret"] as const;
/** Each cell computer carries its own, reported as `cellComputers.<key>.<field>`. */
export const CELL_SECRET_FIELDS = ["uiPassword"] as const;
