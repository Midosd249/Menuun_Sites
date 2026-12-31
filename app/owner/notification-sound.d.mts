export function appointmentInsertIsNewPending(payload: unknown, salonId: string): boolean;
export function notificationInsertIsNewBooking(payload: unknown, salonId: string): boolean;
export declare const STUDIO_ALERT_KINDS: Record<string, string>;
export declare function notificationInsertAlert(payload: unknown, salonId: string):
  { variant: string; notificationId: string; appointmentId: string; payload: Record<string, unknown> } | null;
