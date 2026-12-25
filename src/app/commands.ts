// Command registry, kept apart from the UI so panels and menus can share it.
type Fn = (e?: MouseEvent, x?: number) => unknown;
const reg: Record<string, Fn> = {};
export const register = (o: Record<string, Fn>) => Object.assign(reg, o);
export const cmd = (n: string, e?: MouseEvent, x?: number) => reg[n]?.(e, x);
export const pageMenu = (e: MouseEvent, insert: boolean) => cmd(insert ? 'insertMenu' : 'pageMenu', e);
