import { ACTIVE_CHARACTER_STORAGE_KEY } from './storageNames.js';

export const GLOBAL_SECTIONS = [
  ['characters', 'Characters', 'Characters'],
  ['content', 'Content', 'Content'],
  ['homebrew', 'Homebrew', 'Homebrew'],
];

const SECTION_KEYS = new Set(GLOBAL_SECTIONS.map(([key]) => key));

export function getGlobalNavigationTabs(openCharacterId) {
  return [
    ...(openCharacterId
      ? [
          {
            key: 'workspace',
            section: 'characters',
            characterSurface: 'workspace',
            label: openCharacterId,
            compactLabel: openCharacterId,
          },
        ]
      : []),
    {
      key: 'collection',
      section: 'characters',
      characterSurface: 'collection',
      label: 'Characters',
      compactLabel: 'Characters',
    },
    ...GLOBAL_SECTIONS.filter(([key]) => key !== 'characters').map(
      ([key, label, compactLabel]) => ({
        key,
        section: key,
        characterSurface: null,
        label,
        compactLabel,
      }),
    ),
  ];
}

export function createNavigationState(hash = globalThis.location?.hash) {
  const browseRules = hash === '#rules';
  let savedCharacterId = null;
  try {
    savedCharacterId = globalThis.localStorage?.getItem(ACTIVE_CHARACTER_STORAGE_KEY) || null;
  } catch {
    // Storage can be unavailable in privacy mode and in non-browser tests.
  }
  return {
    activeSection: browseRules ? 'content' : 'characters',
    characterSurface: savedCharacterId ? 'workspace' : 'collection',
    openCharacterId: savedCharacterId,
    workspaceTab: hash === '#play' && savedCharacterId ? 'play' : 'build',
    cloudOpen: false,
    visitedSections: {
      content: browseRules,
      homebrew: false,
    },
  };
}

export function navigationReducer(state, action) {
  switch (action.type) {
    case 'select-section': {
      if (!SECTION_KEYS.has(action.section)) return state;
      return {
        ...state,
        activeSection: action.section,
        visitedSections:
          action.section === 'characters'
            ? state.visitedSections
            : {
                ...state.visitedSections,
                [action.section]: true,
              },
      };
    }
    case 'open-character':
      return {
        ...state,
        activeSection: 'characters',
        characterSurface: 'workspace',
        openCharacterId: action.id,
        workspaceTab: action.id === state.openCharacterId ? state.workspaceTab : 'build',
      };
    case 'select-workspace-tab':
      return { ...state, workspaceTab: action.tab };
    case 'show-play':
      return {
        ...state,
        activeSection: 'characters',
        characterSurface: state.openCharacterId ? 'workspace' : 'collection',
        workspaceTab: state.openCharacterId ? 'play' : 'build',
      };
    case 'show-collection':
      try {
        globalThis.localStorage?.removeItem(ACTIVE_CHARACTER_STORAGE_KEY);
      } catch {
        // Best effort only; navigation state remains authoritative for this tab.
      }
      return {
        ...state,
        activeSection: 'characters',
        characterSurface: 'collection',
      };
    case 'show-workspace':
      if (!state.openCharacterId) return state;
      return {
        ...state,
        activeSection: 'characters',
        characterSurface: 'workspace',
      };
    case 'character-deleted':
      if (state.openCharacterId !== action.id) return state;
      return {
        ...state,
        activeSection: 'characters',
        characterSurface: 'collection',
        openCharacterId: null,
      };
    case 'open-cloud':
      return { ...state, cloudOpen: true };
    case 'close-cloud':
      return { ...state, cloudOpen: false };
    default:
      return state;
  }
}
