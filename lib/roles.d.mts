export type SalonRole = "owner" | "manager" | "receptionist" | "specialist";
export type OwnerTab =
  | "overview"
  | "appointments"
  | "services"
  | "team"
  | "growth"
  | "settings";
export declare const ROLES: SalonRole[];
export declare const ASSIGNABLE_ROLES: Array<
  "manager" | "receptionist" | "specialist"
>;
export declare const OWNER_TABS: OwnerTab[];
export declare function isSalonRole(role: unknown): role is SalonRole;
export declare function canViewRevenue(role: unknown): boolean;
export declare function canEditContent(role: unknown): boolean;
export declare function canManageTeam(role: unknown): boolean;
export declare function canRecordPayment(role: unknown): boolean;
export declare function visibleTabs(role: unknown): OwnerTab[];
export declare function canViewTab(role: unknown, tab: unknown): boolean;
