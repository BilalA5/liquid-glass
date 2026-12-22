'use client';
import { useEffect, useRef, type ComponentProps } from 'react';
import { liquidGlass, type LiquidOptions } from './liquid-glass.js';
import './liquid-glass.css';

/** Wraps a backdrop and its panels. Mark children with data-liquid-backdrop, data-liquid-under and data-liquid. */
export function LiquidStage({ options, children, ...rest }: ComponentProps<'section'> & { options?: LiquidOptions }) {
  const ref = useRef<HTMLElement>(null);
  const first = useRef(options); // read once; use the returned stage's setLight and setMaterial for live changes
  useEffect(() => {
    if (!ref.current) return;
    const stage = liquidGlass(ref.current, first.current);
    // React adds and removes panels without telling anyone, so watch for it.
    const count = () => ref.current?.querySelectorAll('[data-liquid], [data-liquid-under]').length ?? 0;
    let n = count();
    const mo = new MutationObserver(() => { const now = count(); if (now !== n) { n = now; stage.refresh(); } });
    mo.observe(ref.current, { childList: true, subtree: true });
    return () => { mo.disconnect(); stage.destroy(); };
  }, []);
  return <section ref={ref} data-liquid-stage="" {...rest}>{children}</section>;
}
