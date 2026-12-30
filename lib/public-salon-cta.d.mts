export declare function resolvePublicSalonCtas(input?: {
  serviceCount?: number;
  hasWhatsapp?: boolean;
  hasPhone?: boolean;
}): {
  bookTarget: "booking" | "whatsapp" | null;
  canBook: boolean;
  showExploreServices: boolean;
  hasContact: boolean;
};

export declare function emptyStateMessage(
  kind: "services" | "booking" | "hours",
  english: boolean,
  hasContact: boolean,
): string;
