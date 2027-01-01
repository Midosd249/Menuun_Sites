export const STAGES: { key: string; ar: string; en: string }[];
export function customerStage(facts: Record<string, unknown>, now?: number): string;
export function stageLabel(key: string, ar?: boolean): string;
export function stageNextAction(key: string, ar?: boolean): string;
export function whatsappOutreach(args: { phone?: string | null; name?: string | null; salonName?: string | null; stage: string; ar?: boolean }): string | null;
export function salonHealth(facts: Record<string, unknown>, now?: number): { level: string; idleDays: number | null; reasons: string[] };
export function maskPhone(phone?: string | null): string;
export function supportGrantState(grant: Record<string, unknown> | null, now?: number): string;
