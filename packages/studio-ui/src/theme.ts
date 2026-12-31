import { setTheme } from '@king-design/vue';

let applied = false;

export function ensureStudioTheme(): void {
  if (applied) return;
  applied = true;
  setTheme({
    color: {
      primary: '#5370ff',
    },
  });
}
