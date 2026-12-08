// `npm run lint`: catches names that are used but never defined. The build
// does not: such a mistake only shows when that line runs in the browser.
const browser = [
  'window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage',
  'console', 'fetch', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask', 'performance',
  'WebSocket', 'CustomEvent', 'Event', 'KeyboardEvent', 'MouseEvent', 'URL', 'URLSearchParams',
  'Blob', 'File', 'FileReader', 'FormData', 'AbortController', 'Headers', 'Request', 'Response',
  'ResizeObserver', 'IntersectionObserver', 'MutationObserver', 'Image', 'HTMLElement', 'Element',
  'Node', 'DOMParser', 'DOMRect', 'Range', 'getComputedStyle', 'matchMedia', 'crypto',
  'TextEncoder', 'TextDecoder', 'atob', 'btoa', 'structuredClone', 'alert', 'confirm', 'prompt',
  'devicePixelRatio', 'innerWidth', 'innerHeight', 'Worker', 'OffscreenCanvas', 'ImageData',
  'Path2D', 'createImageBitmap', 'ClipboardItem', 'DataTransfer', 'Intl', 'globalThis',
  '__APP_VERSION__',
];
const node = ['process', 'Buffer', 'setImmediate', 'clearImmediate', 'performance', 'console', 'globalThis'];
const readonly = (names) => Object.fromEntries(names.map((name) => [name, 'readonly']));

export default [
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: readonly(browser),
    },
    rules: { 'no-undef': 'error' },
  },
  {
    files: ['test/**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: readonly(node) },
    rules: { 'no-undef': 'error' },
  },
];
