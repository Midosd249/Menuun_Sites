import type { OwnerTab, SalonRole } from "./roles.d.mts";

export type OwnerTabState = {
  tab: OwnerTab;
  section: string | null;
  filter: string | null;
  edit: string | null;
  focus: string | null;
};
export declare const OWNER_TAB_SECTIONS: Record<OwnerTab, string[]>;
export declare const APPOINTMENT_FILTERS: string[];
export declare function parseOwnerTab(
  input:
    | string
    | URLSearchParams
    | Record<string, string | string[] | undefined>
    | null
    | undefined,
  role?: SalonRole | string | null,
): OwnerTabState;
export declare function ownerTabHref(
  tab: OwnerTab | string,
  params?: {
    section?: string | null;
    filter?: string | null;
    edit?: string | null;
    focus?: string | null;
  },
): string;
