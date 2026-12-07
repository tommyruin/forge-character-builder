// The setting stores the open app reads, so a restored backup's settings show
// at once. Theme and "Reduce effects" announce their change through a storage
// event; the split-view preference applies the next time a workspace opens.
import { autosaveSettingStore } from '../autosaveSetting.js';
import { sheetAbilitySettingStore } from '../sheetAbilitySetting.js';
import { sheetColoursSettingStore } from '../sheetColoursSetting.js';
import { sheetFontsSettingStore } from '../sheetFontsSetting.js';
import { sheetLayoutOptionsSettingStore } from '../sheetLayoutOptionsSetting.js';
import { sheetPagesSettingStore } from '../sheetPagesSetting.js';
import { sheetTemplateSettingStore } from '../sheetTemplateSetting.js';
import { settingStoresFor } from './libraryBackup.js';

const live = (store) => ({ get: () => store.getSnapshot(), set: (value) => store.set(value) });

export function liveSettingStores(storage = globalThis.localStorage) {
  return settingStoresFor(
    storage,
    {
      autosave: live(autosaveSettingStore),
      sheetAbilityEmphasis: live(sheetAbilitySettingStore),
      sheetColours: live(sheetColoursSettingStore),
      sheetFonts: live(sheetFontsSettingStore),
      sheetLayoutOptions: live(sheetLayoutOptionsSettingStore),
      sheetPages: live(sheetPagesSettingStore),
      sheetTemplate: {
        get: () => (sheetTemplateSettingStore.getExplicitSnapshot() ? sheetTemplateSettingStore.getSnapshot() : undefined),
        set: (value) => sheetTemplateSettingStore.set(value),
      },
    },
    { announceChanges: true },
  );
}
