// Hotspot of the 35×46 shelf hand. The opaque fingertip sits 12px across and
// 2px down in that box (the top of the index finger in the pointer SVG).
export const POINTER_TIP_X = 12 / 35;
export const POINTER_TIP_Y = 2 / 46;

// clientX/clientY are viewport pixels. A position:fixed hand inside an open
// dialog is positioned against that dialog while the dialog has a translate
// (the menu-dialog-in animation, and the resting translate that keeps the
// same containing block afterwards). `origin` is the hand's border box with
// its transform cleared, so it is the containing block's origin, including
// any CSS zoom baked into origin.width / origin.height.
export function pointerTranslate(clientX, clientY, origin, box) {
  const sx = origin.width / box.width || 1;
  const sy = origin.height / box.height || 1;
  return {
    x: (clientX - origin.left) / sx - POINTER_TIP_X * box.width,
    y: (clientY - origin.top) / sy - POINTER_TIP_Y * box.height,
  };
}
