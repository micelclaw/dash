import { useEffect, useState } from 'react';
import { NATIVE_COLOR_TOKENS, type NativeHostAppearance } from '@/services/native-shell-contract';

const cssVars: Record<(typeof NATIVE_COLOR_TOKENS)[number], string> = {
  background: '--bg',
  surface: '--surface',
  card: '--card',
  hover: '--surface-hover',
  border: '--border',
  text: '--text',
  muted: '--text-dim',
  accent: '--amber',
  accentText: '--primary-foreground',
  danger: '--error',
};

export function useNativeShellAppearance(): NativeHostAppearance | undefined {
  const [appearance, setAppearance] = useState<NativeHostAppearance>();
  useEffect(() => {
    const root = document.documentElement;
    const update = () => {
      const css = getComputedStyle(root);
      const colors = Object.fromEntries(NATIVE_COLOR_TOKENS.flatMap((name) => {
        const value = css.getPropertyValue(cssVars[name]).trim();
        return value && CSS.supports('color', value) ? [[name, value]] : [];
      }));
      const next: NativeHostAppearance = {
        mode: root.dataset.theme === 'light' ? 'light' : 'dark',
        locale: root.lang.toLowerCase().startsWith('es') ? 'es' : 'en',
        colors,
      };
      setAppearance((previous) => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme', 'style', 'class', 'lang'] });
    return () => observer.disconnect();
  }, []);
  return appearance;
}
