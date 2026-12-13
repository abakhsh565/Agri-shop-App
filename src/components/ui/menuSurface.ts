import { createContext, useContext } from "react";

/**
 * "This list is a menu, not a card."
 *
 * A phone shows actions as a sheet: rounded groups, a hairline between rows, air around every
 * block, because the sheet is a small surface floating over the page. A laptop shows the same
 * actions as a menu that drops out of the button that was pressed: one flat run of rows, no
 * separators, and each row lights up when the pointer is over it. Those are the two shapes a
 * reader already knows; what must not happen is the sheet's shape appearing beside a button on a
 * desktop.
 *
 * `Sheet` provides `true` only in its anchored menu mode, and the list primitives read it, so a
 * menu cannot be built out of the sheet's furniture by accident: the surface, the separators and
 * the padding all follow from where the list was opened.
 */
export const MenuSurfaceContext = createContext(false);

export function useMenuSurface(): boolean {
  return useContext(MenuSurfaceContext);
}
