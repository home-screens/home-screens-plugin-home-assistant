/** Written by the build (vite.config.ts) beside the icon files it describes. */
declare module 'virtual:mdi-index' {
  /** The first icon in each dist/mdi/<n>.json, in order. */
  export const ICON_FILE_STARTS: readonly string[];
  /** Changes only when the icon files do. */
  export const ICON_FILES_VERSION: string;
}
