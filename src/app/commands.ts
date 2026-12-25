// Command registry, kept apart from the UI so panels and menus can share it.
type Fn = (e?: MouseEvent) => unknown;
const reg: Record<string, Fn> = {};
export const register = (o: Record<string, Fn>) => Object.assign(reg, o);
export const cmd = (n: string, e?: MouseEvent) => reg[n]?.(e);
export const pageMenu = (e: MouseEvent, insert: boolean) => cmd(insert ? 'insertMenu' : 'pageMenu', e);
