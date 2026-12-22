export interface Material {
  thickness: number; bezel: number | 'full'; gap: number; equator: number; curve: number; ior: number;
  dispersion: number; frost: number; tint: string; density: number; body: number; saturate: number;
  contrast: number; shadow: number; flow: number; iridescence: number; ink?: 'light' | 'dark';
}
export interface Light { azimuth: number; elevation: number; size: number; power: number; color: string; sky: number; caustics: number }
export interface LiquidOptions {
  light?: Partial<Light>; material?: Partial<Material>; quality?: 'balanced' | 'high';
  maxDpr?: number; gpuBudgetMs?: number; forceFallback?: boolean; allowSoftware?: boolean;
}
export interface LiquidStageHandle {
  readonly active: boolean; readonly reason?: string;
  refresh(): void; invalidate(freshBackdrop?: boolean): void;
  setLight(next: Partial<Light>): void; setMaterial(el: Element, next: Partial<Material>): void;
  stats(): Record<string, unknown>; benchmark?(redraws?: number): number; destroy(): void;
}
export const MATERIALS: Record<'clear' | 'regular' | 'thick' | 'bead', Material>;
export const LIGHT: Light;
export function liquidGlass(stage: Element, options?: LiquidOptions): LiquidStageHandle;
