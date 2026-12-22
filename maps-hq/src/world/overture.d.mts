import type { Footprint, Footprints } from './real';
export const OVERTURE_HOST: string;
export function toFootprints(feature: unknown): Footprint[];
export function boxAround(lng: number, lat: number, km: number): [number, number, number, number];
export function tilesIn(box: number[]): [number, number][];
export function latestRelease(xml: string): string | null;
export function mergeTiles(features: unknown[], box: number[]): Footprint[];
export function fetchFootprints(lng: number, lat: number, km?: number): Promise<{ release: string; collection: Footprints }>;
