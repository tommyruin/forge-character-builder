/**
 * The default shell's theme list. JSX-free so the build can read it in Node
 * (vite.config.ts writes AVAILABLE_THEMES into index.html's pre-boot script);
 * every host shell directory supplies a theme.js of this shape.
 */

export const AVAILABLE_THEMES = ["dark", "light", "retro"];
export const DEFAULT_THEME = AVAILABLE_THEMES.includes(import.meta.env?.VITE_FCB_DEFAULT_THEME)
  ? import.meta.env.VITE_FCB_DEFAULT_THEME
  : "dark";
