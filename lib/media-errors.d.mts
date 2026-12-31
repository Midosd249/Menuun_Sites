export declare const GALLERY_LIMIT: number;
export declare const MAX_IMAGE_BYTES: number;
export declare const MAX_VIDEO_BYTES: number;
export declare function isHeicFile(file: { type?: string; name?: string } | null): boolean;
export declare function validateImagePick(file: { type?: string; name?: string; size?: number } | null, lang?: string): string | null;
export declare function validateVideoPick(file: { type?: string; name?: string; size?: number } | null, lang?: string): string | null;
export declare function mediaErrorMessage(error: unknown, lang?: string): string;
