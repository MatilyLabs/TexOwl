/**
 * LaTeX command definitions for autocomplete.
 * The data lives in shared/latex/*.js; this file keeps the original entry
 * point so existing imports keep working.
 */
import { BASE_COMMANDS } from './latex/commands-base.js';
import { TEXT_COMMANDS } from './latex/commands-text.js';
import { MATH_COMMANDS } from './latex/commands-math.js';
import { PACKAGE_COMMANDS } from './latex/commands-packages.js';
import { ENVIRONMENT_LIST } from './latex/environments.js';
import { PACKAGES, PACKAGE_DETAILS, COMMON_PACKAGES } from './latex/packages.js';

export const ENVIRONMENTS = ENVIRONMENT_LIST;

export const COMMANDS = [
  ...BASE_COMMANDS,
  ...TEXT_COMMANDS,
  ...MATH_COMMANDS,
  ...PACKAGE_COMMANDS,
];

export { PACKAGES, PACKAGE_DETAILS, COMMON_PACKAGES };
export {
  DOCUMENT_CLASSES, BEAMER_THEMES, BEAMER_COLOR_THEMES, BIBLIOGRAPHY_STYLES,
  PAGE_STYLES, PAGE_NUMBERINGS, COLOR_NAMES, TIKZ_LIBRARIES,
} from './latex/arguments.js';
export { COMMON_COMMANDS, COMMON_COMMAND_BOOSTS, COMMON_ENVIRONMENTS, DEMOTED_COMMANDS } from './latex/common.js';
