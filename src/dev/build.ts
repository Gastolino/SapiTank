/** Identifies the build a report came from; Vite fills these in at build time. */
declare const __APP_VERSION__: string;
declare const __BUILD_ID__: string;
declare const __BUILD_TIME__: string;

export const BUILD = {
  version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev',
  id: typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'local',
  time: typeof __BUILD_TIME__ === 'string' ? __BUILD_TIME__ : '',
};

export const buildLabel = (): string => `${BUILD.version}+${BUILD.id}`;
