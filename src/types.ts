export interface Bin {
  id: string;
  lat: number;
  lng: number;
  fill: number;
  location: string;
}

export type MarkerColor = 'red' | 'yellow' | 'green';

export const getMarkerColor = (fill: number): MarkerColor => {
  if (fill > 80) return 'red';
  if (fill >= 40) return 'yellow';
  return 'green';
};
