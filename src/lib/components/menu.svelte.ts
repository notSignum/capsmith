export const menu = $state<{ open: boolean; x: number; y: number; wordId: string | null }>({
  open: false,
  x: 0,
  y: 0,
  wordId: null,
});

export function openMenu(x: number, y: number, wordId: string) {
  menu.x = x;
  menu.y = y;
  menu.wordId = wordId;
  menu.open = true;
}

export function closeMenu() {
  menu.open = false;
}
