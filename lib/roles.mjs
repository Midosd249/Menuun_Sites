// Salon member roles and what each role may see/do in the studio.
//
// This module is a UI mirror only: the batch-2 migration enforces the same
// rules in the database (RLS policies, column grants and RPC guards), so
// hiding a tab here is never the security boundary.
//
// Role summary:
// - owner: everything, including team management (invitations, role changes,
//   deactivation) and slug changes. Exactly one owner per salon.
// - manager: content, appointments, featured/order, revenue. No team
//   management and no slug change.
// - receptionist: appointments (all of the salon's) and recording payments.
//   Services/team tabs are view-only for this role (the database rejects
//   content writes), and there is no settings tab and no revenue.
// - specialist: linked to one barber profile; sees only their own
//   appointments and may update their status/note, never reschedule or
//   reassign them. Team tab is view-only. No services/settings/revenue.

export const ROLES = ["owner", "manager", "receptionist", "specialist"];

// Roles an owner may invite or assign. Ownership itself is never assignable
// through invitations or set_member_role.
export const ASSIGNABLE_ROLES = ["manager", "receptionist", "specialist"];

export const OWNER_TABS = [
  "overview",
  "appointments",
  "services",
  "team",
  "growth",
  "settings",
];

const VISIBLE_TABS = {
  owner: OWNER_TABS,
  manager: OWNER_TABS,
  // View-only services/team: receptionists need prices and who is on shift,
  // but canEditContent() is false and the database enforces that.
  receptionist: ["overview", "appointments", "services", "team", "growth"],
  specialist: ["overview", "appointments", "team", "growth"],
  // Temporary client-granted Menuun support permit (owner-admin batch):
  // edit sees like a manager, view is read-only; DB enforces both.
  support_edit: OWNER_TABS,
  support_view: ["overview", "appointments", "services", "team", "growth"],
};

export function isSalonRole(role) {
  return typeof role === "string" && ROLES.includes(role);
}

export function canViewRevenue(role) {
  return role === "owner" || role === "manager";
}

export function canEditContent(role) {
  return role === "owner" || role === "manager";
}

// Invitations, role changes and deactivation are owner-only.
export function canManageTeam(role) {
  return role === "owner";
}

// Recording a payment on a completed appointment (record_appointment_payment).
// Specialists never see payment fields.
export function canRecordPayment(role) {
  return role === "owner" || role === "manager" || role === "receptionist";
}

// Tabs the role may open, in display order. Unknown/absent roles get none,
// so callers fail closed instead of defaulting to the owner view. Returns a
// fresh array so callers cannot mutate the shared table.
export function visibleTabs(role) {
  const tabs = VISIBLE_TABS[role];
  return tabs ? [...tabs] : [];
}

export function canViewTab(role, tab) {
  return visibleTabs(role).includes(tab);
}
