export type RegionId = 'hn-vnpt' | 'hcm-viettel';

export interface RegionMeta {
  id: RegionId;
  name: string;
  city: 'Hanoi' | 'Ho Chi Minh City';
  carrier: 'VNPT' | 'Viettel';
  /** Default region for clients with no region pin. */
  default?: boolean;
}

export const REGIONS: Readonly<Record<RegionId, RegionMeta>> = Object.freeze({
  'hn-vnpt': {
    id: 'hn-vnpt',
    name: 'Hanoi (VNPT IDC)',
    city: 'Hanoi',
    carrier: 'VNPT',
    default: true,
  },
  'hcm-viettel': {
    id: 'hcm-viettel',
    name: 'Ho Chi Minh City (Viettel IDC)',
    city: 'Ho Chi Minh City',
    carrier: 'Viettel',
  },
});

export function isRegion(s: string): s is RegionId {
  return s in REGIONS;
}
