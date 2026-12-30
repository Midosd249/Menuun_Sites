export type Coordinates = { latitude: number; longitude: number };
export type Directions = { href: string; kind: "coordinates" | "address" | "maps-link" };
export function validCoordinates(
  latitude: number | string | null | undefined,
  longitude: number | string | null | undefined,
): Coordinates | null;
export function isGoogleMapsHost(hostname: unknown): boolean;
export function parseCoordinatesInput(input: unknown): Coordinates | null;
export function buildDirections(input: {
  latitude?: number | string | null;
  longitude?: number | string | null;
  address?: string | null;
  googleMapsUrl?: string | null;
}): Directions | null;
