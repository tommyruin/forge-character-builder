import {
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "../../api";
import { useWorkspace } from "../WorkspaceContext";
import DescriptionPanel from "../DescriptionPanel";
import Icon from "../Icon";
import SectionNav from "../SectionNav";
import WorkspaceTabLayout, { WorkspaceBand } from "../WorkspaceTabLayout";
import useMobileDescriptionNavigation from "../../hooks/useMobileDescriptionNavigation";
import {
  InformationButton,
  InspectableItemButton,
} from "../InspectableItemControls";
import Modal from "../Modal";
import Disclosure from "../Disclosure";
import { summarizeItem } from "../custom/draftModel";
import { baseOptionLabel, resolveMagicBaseAction } from "../magicBaseAction";
import {
  newItemCardOptions,
  sheetLayoutOptionsSettingStore,
} from "../../sheetLayoutOptionsSetting.js";
import { createCustomItemDraft } from "@forge-cb/engine/custom";
import CustomItemModal from "../custom/CustomItemModal";
import ItemDetailsModal from "../custom/ItemDetailsModal";
import { CustomBadge, useCustomContent } from "../custom/CustomEntries";
import { makeCustomServices } from "../custom/customServices";
import { localStore } from "../../transport/localStore";
import { sourceLabel } from "../sourceLabel";

/** @typedef {import("../../transport/engineTransport.ts").ContentElementsParams} ContentElementsParams */

// Custom items are the same capability as custom features: the engine stores them in the character.
const canCustom = typeof api.characters.saveCustomDraft === "function";
const canRename = typeof api.characters.setItemDetails === "function";

// Engine-provided equip-slot tokens -> button labels. The engine classifies by the
// item's real equipment slots, so magic armor yields ['armor'] and shows "Equip"
// rather than the Main/Off-hand buttons a display-type guess would produce.
const EQUIP_ACTION_LABELS = {
  armor: "Equip",
  primary: "Main hand",
  secondary: "Off hand",
  "primary-twohanded": "Two-handed",
  // A slotless item fills no hand or armor slot: it is simply worn.
  worn: "Wear",
};

const EQUIP_ACTION_ICONS = {
  armor: "armor",
  primary: "main-hand",
  secondary: "off-hand",
  "primary-twohanded": "two-handed",
  worn: "check",
};

function categorySlug(value) {
  return String(value ?? "category")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "category";
}

export function normalizeEquipmentCategories(value) {
  const usedKeys = new Set();
  return (Array.isArray(value) ? value : []).flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const label = String(raw.label ?? raw.name ?? raw.key ?? raw.id ?? "").trim();
    if (!label) return [];
    const baseKey = String(raw.key ?? raw.id ?? categorySlug(label)).trim() || categorySlug(label);
    let key = baseKey;
    let suffix = 2;
    while (usedKeys.has(key)) key = `${baseKey}-${suffix++}`;
    usedKeys.add(key);
    return [{
      ...raw,
      key,
      label,
      elementType: raw.elementType ?? null,
      itemCategory: raw.itemCategory ?? null,
      equipSetter: raw.equipSetter ?? null,
    }];
  });
}

// The equip locations to offer for an item. Uses the engine's classification;
// falls back to the display-type guess only if an older payload omits the field.
function equipLocationsFor(item) {
  if (item.equipLocations?.length) return item.equipLocations;
  return item.type === "Armor" ? ["armor"] : ["primary", "secondary"];
}

// EQUIPMENT tab: the catalog sub-tab browses content and adds items (toast + "×N owned"
// badge confirm each add); the Inventory sub-tab is the single management surface,
// so the catalog carries no inventory dock of its own.
const escapeHtml = (text) =>
  String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// A custom item's own text for the description panel: what its author wrote, or, when they wrote
// nothing, what the item does in plain words.
export function customItemText(draft) {
  const written = String(draft?.description ?? "").trim();
  if (written) {
    return written
      .split(/\n\s*\n/)
      .map((paragraph) => `<p>${escapeHtml(paragraph.trim()).replace(/\n/g, "<br>")}</p>`)
      .join("");
  }
  const lines = summarizeItem(draft);
  return lines.length > 0 ? `<ul>${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>` : undefined;
}

// The five coins, smallest first: the record key, the abbreviation and the coin's name.
const COIN_KINDS = [
  ["copper", "CP", "Copper"],
  ["silver", "SP", "Silver"],
  ["electrum", "EP", "Electrum"],
  ["gold", "GP", "Gold"],
  ["platinum", "PP", "Platinum"],
];

export default function EquipmentTab() {
  const {
    id,
    detail,
    busy,
    run,
    notify,
    getCachedResource,
    setCachedResource,
    resetPrimaryScroll,
  } = useWorkspace();
  const [subTab, setSubTab] = useState("catalog");
  const [inventory, setInventory] = useState(null);
  // The custom item dialog (null when closed; `entry` null makes a new item) and the
  // rename / notes dialog for one record.
  const [customDialog, setCustomDialog] = useState(null);
  const [detailsDialog, setDetailsDialog] = useState(null);
  const [inspected, setInspected] = useState(null);
  const [extracting, setExtracting] = useState(null);
  const [stowing, setStowing] = useState(null);
  const [flashIds, setFlashIds] = useState(() => new Set());
  const [error, setError] = useState(null);
  const physicalInventory = inventory
    ? {
        ...inventory,
        items: inventory.items.filter((item) => item.isPhysicalEquipment),
      }
    : null;

  const refreshInventory = useCallback(
    (force = false) => {
      getCachedResource(`inventory:${id}`, () => api.characters.inventory(id), {
        force,
      })
        .then((data) => {
          setError(null);
          setInventory(data);
        })
        .catch((e) => setError(e.message));
    },
    [getCachedResource, id],
  );

  useEffect(() => {
    refreshInventory();
  }, [refreshInventory]);

  const mutate = async (operation) => {
    const result = await run(operation);
    if (result?.items) {
      setCachedResource(`inventory:${id}`, result);
      setInventory(result);
    } else refreshInventory();
    return result;
  };

  const rulesetMode = detail?.rulesetMode;
  // A custom item save answers with the character, not the inventory, so every change the
  // dialog makes reads the inventory again afterwards.
  const customServices = useMemo(
    () =>
      canCustom
        ? makeCustomServices({
            api,
            store: localStore,
            id,
            run: async (operation) => {
              const result = await run(operation);
              refreshInventory(true);
              return result;
            },
            ruleset: rulesetMode,
          })
        : null,
    [id, rulesetMode, run, refreshInventory],
  );
  const { entries: customItems } = useCustomContent(customServices, inventory, "item");
  const customItemsById = useMemo(
    () => new Map(customItems.map((entry) => [entry.elementId, entry])),
    [customItems],
  );

  // The custom entry behind a record: its adorner when it is laid over a base, else the record itself.
  const customEntryOf = (item) =>
    customItemsById.get(item.displayElementId) ?? customItemsById.get(item.itemId) ?? null;

  const saveDetails = async (item, details) => {
    try {
      await mutate(() => api.characters.setItemDetails(id, item.identifier, details));
      setDetailsDialog(null);
      notify(
        <>
          Saved <strong>{details.name || item.defaultName}</strong>
        </>,
      );
    } catch {
      // run() already surfaced the failure in the workspace error banner.
    }
  };

  // A line of plain gear: reuse the custom gear of the same name this character already has, so
  // adding five torches over five days is one stack, not five items.
  const addCustomGear = async (name, amount) => {
    const draftName = name.trim();
    if (draftName === "" || !customServices) return;
    const existing = customItems.find(
      (entry) =>
        entry.draft.template === "gear" &&
        entry.draft.name.trim().toLowerCase() === draftName.toLowerCase(),
    );
    try {
      if (existing) {
        await mutate(() => api.characters.addItem(id, existing.elementId, amount, null));
      } else {
        await customServices.save(
          { ...createCustomItemDraft("gear", draftName), stackable: true },
          { amount },
        );
      }
      notify(
        <>
          Added <strong>{draftName}</strong> to your inventory
        </>,
      );
    } catch {
      // run() already surfaced the failure in the workspace error banner.
    }
  };

  // Flash rows whose entry is new or whose stack grew, so an Add is visibly confirmed.
  const flashChangedRows = (before, updated) => {
    if (!updated?.items) return;
    const previous = new Map(
      (before?.items ?? []).map((entry) => [entry.identifier, entry.amount]),
    );
    const changed = updated.items
      .filter(
        (entry) =>
          !previous.has(entry.identifier) ||
          previous.get(entry.identifier) < entry.amount,
      )
      .map((entry) => entry.identifier);
    if (!changed.length) return;
    setFlashIds(new Set(changed));
    window.setTimeout(() => setFlashIds(new Set()), 2000);
  };

  const addItem = async (
    item,
    amount = 1,
    baseElementId = null,
    baseName = null,
  ) => {
    const before = inventory;
    try {
      // Smart cards is read at the moment of the add; it only ever decides
      // the card of the record being added.
      const cardOptions = newItemCardOptions(
        sheetLayoutOptionsSettingStore.getSnapshot(),
      );
      const result = await mutate(() =>
        cardOptions
          ? api.characters.addItem(
              id,
              item.id,
              amount,
              baseElementId,
              cardOptions,
            )
          : api.characters.addItem(id, item.id, amount, baseElementId),
      );
      flashChangedRows(before, result);
      notify(
        <>
          Added{" "}
          <strong>{baseName ? `${item.name} (${baseName})` : item.name}</strong>{" "}
          to your inventory
        </>,
      );
    } catch {
      // run() already surfaced the failure in the workspace error banner.
    }
  };

  const extractItem = async (item, selections) => {
    const before = inventory;
    try {
      // Unpacked records are new items too: smart cards decides theirs.
      const cardOptions = newItemCardOptions(
        sheetLayoutOptionsSettingStore.getSnapshot(),
      );
      const result = await mutate(() =>
        cardOptions
          ? api.characters.extractItem(
              id,
              item.identifier,
              selections,
              cardOptions,
            )
          : api.characters.extractItem(id, item.identifier, selections),
      );
      flashChangedRows(before, result);
      setExtracting(null);
      notify(
        <>
          Extracted <strong>{item.name}</strong> into your inventory
        </>,
      );
    } catch {
      // run() keeps the pack intact and surfaces the engine error.
    }
  };

  // Moving part of a stack: the engine splits the record (or joins an
  // identical stack already in the destination) and keeps the remainder
  // where it was.
  const stowItem = async (amount) => {
    if (!stowing) return;
    const { item, storage } = stowing;
    try {
      await mutate(() =>
        api.characters.setItemStorage(id, item.identifier, storage, amount),
      );
      setStowing(null);
      notify(
        storage ? (
          <>
            Stowed <strong>{amount} × {item.name}</strong> in{" "}
            <strong>{storage}</strong>
          </>
        ) : (
          <>
            Returned <strong>{amount} × {item.name}</strong> to your inventory
          </>
        ),
      );
    } catch {
      // run() keeps the record where it was and surfaces the engine error.
    }
  };

  // The band belongs to the tab, but the shell belongs to whichever view is
  // showing: each view brings its own rail, and a rail has to be a child of the
  // shell to be part of the band stack. Passing the band down keeps one shell
  // per render rather than nesting a second layout inside the first.
  const band = (
    <WorkspaceBand>
      <nav
        className="fcb-secondary-tabs fcb-segmented-tabs"
        aria-label="Equipment sections"
      >
        {[
          ["catalog", "Equipment"],
          [
            "inventory",
            physicalInventory
              ? `Inventory (${physicalInventory.items.length})`
              : "Inventory",
          ],
        ].map(([key, label]) => (
          <button
            key={key}
            aria-current={subTab === key ? "page" : undefined}
            className={`fcb-tab ${subTab === key ? "is-active" : ""}`}
            onClick={() => {
              setSubTab(key);
              resetPrimaryScroll();
            }}
          >
            {label}
          </button>
        ))}
      </nav>
    </WorkspaceBand>
  );

  const notices = error ? <p className="fcb-alert mb-4">{error}</p> : null;
  const modals = (
    <>
      <ExtractEquipmentModal
        item={extracting}
        busy={busy}
        onClose={() => setExtracting(null)}
        onConfirm={extractItem}
      />
      <StowQuantityModal
        move={stowing}
        busy={busy}
        onClose={() => setStowing(null)}
        onConfirm={stowItem}
      />
      {customDialog && customServices && (
        <CustomItemModal
          key={customDialog.entry?.elementId ?? "new"}
          services={customServices}
          characterName={detail?.name ?? "this character"}
          entry={customDialog.entry}
          initialTemplate={customDialog.template}
          onClose={() => setCustomDialog(null)}
          onSaved={(saved) => {
            if (saved) {
              notify(
                <>
                  {customDialog.entry ? "Saved" : "Added"} <strong>{saved.draft.name}</strong>
                </>,
              );
            }
          }}
        />
      )}
      {detailsDialog && (
        <ItemDetailsModal
          key={detailsDialog.item.identifier}
          item={detailsDialog.item}
          busy={busy}
          onClose={() => setDetailsDialog(null)}
          onSave={saveDetails}
        />
      )}
    </>
  );

  if (subTab === "inventory") {
    return physicalInventory ? (
      <Inventory
        band={band}
        notices={notices}
        modals={modals}
        inventory={physicalInventory}
        busy={busy}
        flashIds={flashIds}
        onInspect={setInspected}
        inspected={inspected}
        onEquip={(identifier, location) =>
          mutate(() => api.characters.equipItem(id, identifier, location))
        }
        onSetItemAmount={(identifier, amount) =>
          mutate(() => api.characters.setItemAmount(id, identifier, amount))
        }
        onSetStorage={(item, storage) => {
          // A stack moves in whatever portion the player chooses; a single
          // record moves whole, as it always has.
          if (item.amount > 1) {
            setStowing({ item, storage });
            return undefined;
          }
          return mutate(() =>
            api.characters.setItemStorage(id, item.identifier, storage),
          );
        }}
        onAttune={(identifier, attuned) =>
          mutate(() => api.characters.attuneItem(id, identifier, attuned))
        }
        onSetPresentation={(identifier, presentation) =>
          mutate(() =>
            api.characters.setItemPresentation(id, identifier, presentation),
          )
        }
        onExtract={setExtracting}
        onRemove={(identifier) =>
          mutate(() => api.characters.removeItem(id, identifier))
        }
        customEntryOf={canCustom ? customEntryOf : undefined}
        onEditCustom={
          canCustom
            ? (entry) => setCustomDialog({ entry, template: entry.draft.template })
            : undefined
        }
        onRename={
          canRename
            ? (item) => setDetailsDialog({ item })
            : undefined
        }
        onAddGear={canCustom ? addCustomGear : undefined}
        onAddAttack={async (identifier) => {
          // Equipping a weapon adds its row automatically; this is the way in
          // for one that is carried rather than wielded.
          await run(() =>
            api.characters.createAttack(id, { mode: "weapon", identifier }),
          );
          refreshInventory(true);
          notify("Attack row added. Edit it on the Manage tab.");
        }}
        onSetCoins={(coins) => mutate(() => api.characters.setCoins(id, coins))}
      />
    ) : (
      <WorkspaceTabLayout className="fcb-equipment-tab" bands={band}>
        {notices}
        {modals}
      </WorkspaceTabLayout>
    );
  }

  return (
    <Catalog
      band={band}
      notices={notices}
      modals={modals}
      busy={busy}
      inventory={physicalInventory}
      onInspect={setInspected}
      onAdd={addItem}
      inspected={inspected}
      customItemIds={new Set(customItems.map((entry) => entry.elementId))}
      onCustomItem={
        canCustom ? () => setCustomDialog({ entry: null, template: "weapon" }) : undefined
      }
    />
  );
}

export function EquipmentCategoryError({ message, onRetry }) {
  return (
    <div className="fcb-alert" role="alert">
      <p>Equipment categories could not be loaded: {message}</p>
      <button type="button" className="fcb-button mt-3" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

function Catalog({
  band,
  notices,
  modals,
  busy,
  inventory,
  onAdd,
  onInspect,
  inspected,
  customItemIds,
  onCustomItem,
}) {
  const {
    id,
    detail,
    registerPrimaryScroll,
    registerDetailsScroll,
    resetPrimaryScroll,
    libraryRevision,
    active,
    createLibraryPickerRefreshController,
    ensureLibraryRevisionReady,
  } = useWorkspace();
  const [categories, setCategories] = useState(null);
  const [categoryError, setCategoryError] = useState(null);
  const [categoryRequest, setCategoryRequest] = useState(0);
  const [categoryKey, setCategoryKey] = useState(null);
  const [categoryRefreshing, setCategoryRefreshing] = useState(false);
  const [categoryRefreshError, setCategoryRefreshError] = useState(null);
  const [categoryRefreshAttempt, setCategoryRefreshAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [searchResult, setSearchResult] = useState({
    key: null,
    page: null,
    error: null,
  });
  const [searchRequest, setSearchRequest] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchRefreshing, setSearchRefreshing] = useState(false);
  const [searchRefreshError, setSearchRefreshError] = useState(null);
  const [searchRefreshAttempt, setSearchRefreshAttempt] = useState(0);
  const searchContainer = useRef(null);
  const [page, setPage] = useState(null);
  const [skip, setSkip] = useState(0);
  const [equipmentKind, setEquipmentKind] = useState("");
  const [rarity, setRarity] = useState("");
  const [proficiency, setProficiency] = useState(/** @type {"" | "proficient" | "not-proficient"} */ (""));
  const [priceCeiling, setPriceCeiling] = useState("");
  const [sort, setSort] = useState(/** @type {ItemSort} */ ("name"));
  const shoppingFilters = useMemo(() => ({
    sort,
    equipmentKind: equipmentKind || undefined,
    rarity: rarity || undefined,
    proficiency: proficiency || undefined,
    maxPriceGp: priceCeiling === "" ? undefined : Number(priceCeiling),
  }), [sort, equipmentKind, rarity, proficiency, priceCeiling]);
  useEffect(() => { setSkip(0); }, [shoppingFilters]);
  // The magic item awaiting a base-weapon/armor choice, with its legal base options
  // preloaded (distinct from `inspected`, which only drives the description panel).
  const [baseItem, setBaseItem] = useState(null);
  // The magic item whose base options are being fetched after an Add press.
  const [basePending, setBasePending] = useState(null);
  const [baseError, setBaseError] = useState(null);
  const [categoryRefreshController] = useState(() =>
    createLibraryPickerRefreshController(libraryRevision),
  );
  const [searchRefreshController] = useState(() =>
    createLibraryPickerRefreshController(libraryRevision),
  );
  const searchRequestGeneration = useRef(0);
  const categoryPageRequestGeneration = useRef(0);
  const { inspect: inspectItem, descriptionPanelProps } =
    useMobileDescriptionNavigation({
      onInspect,
      registerDetailsScroll,
    });

  const activeCategory =
    categories?.find((category) => category.key === categoryKey) ??
    categories?.[0] ??
    null;
  const needsBase = Boolean(activeCategory?.equipSetter);
  const showBaseSelector = Boolean(baseItem);
  const baseSlot = baseItem?.slot ?? null;
  const ruleset = detail?.rulesetMode ?? "all";
  const searchResultKey = debouncedSearch
    ? `${debouncedSearch}\u0000${ruleset}\u0000${searchRequest}\u0000${JSON.stringify(shoppingFilters)}`
    : null;
  const activeSearchResult =
    searchResult.key === searchResultKey ? searchResult : null;

  const loadCategories = useCallback(
    () => api.content.equipmentCategories(id).then(normalizeEquipmentCategories),
    [id],
  );

  useEffect(() => {
    if (!active || categories !== null) return undefined;
    let alive = true;
    loadCategories()
      .then((result) => {
        if (!alive) return;
        setCategoryError(null);
        setCategories(result);
        setCategoryKey((current) =>
          result.some((category) => category.key === current)
            ? current
            : (result[0]?.key ?? null),
        );
      })
      .catch((caught) => {
        if (!alive) return;
        setCategoryError(
          caught?.message ?? "The equipment categories request failed.",
        );
      });
    return () => {
      alive = false;
    };
  }, [active, categories, categoryRequest, loadCategories]);

  useEffect(() => {
    if (!active || libraryRevision === 0) {
      return undefined;
    }
    const request = categoryRefreshController.request(
      libraryRevision,
      active,
      () =>
        ensureLibraryRevisionReady(libraryRevision, active).then(() => {
          api.content.clearCache?.();
          return loadCategories();
        }),
    );
    if (!request) return undefined;
    let alive = true;
    Promise.resolve().then(() => {
      if (!alive) return;
      setCategoryRefreshing(true);
      setCategoryRefreshError(null);
    });
    request
      .then((result) => {
        if (!alive || result.stale) return;
        categoryPageRequestGeneration.current += 1;
        setCategories(result.value);
        setCategoryKey((current) =>
          result.value.some((category) => category.key === current)
            ? current
            : (result.value[0]?.key ?? null),
        );
        setCategoryRefreshing(false);
      })
      .catch((caught) => {
        if (!alive) return;
        setCategoryRefreshing(false);
        setCategoryRefreshError(caught.message);
      });
    return () => {
      alive = false;
    };
  }, [
    active,
    categoryRefreshAttempt,
    ensureLibraryRevisionReady,
    libraryRevision,
    loadCategories,
    categoryRefreshController,
  ]);

  // Adding a magic weapon/armor: only ask for a base when there is a real choice.
  // Zero legal bases -> add directly; exactly one -> add on that base immediately;
  // more than one -> open the base picker with the options already loaded.
  const addMagicItem = async (item) => {
    setBasePending(item.id);
    setBaseError(null);
    try {
      const res = await api.characters.itemOptions(id, item.id);
      const action = resolveMagicBaseAction(res);
      if (action.requiresSelection) {
        setBaseItem({
          id: item.id,
          name: item.name,
          options: action.options,
          slot: action.slot,
        });
        setSearchOpen(false);
        inspectItem(item.id);
      } else {
        setBaseItem(null);
        await onAdd(item, 1, action.baseElementId, action.baseName);
      }
    } catch (e) {
      setBaseError(e.message);
    } finally {
      setBasePending(null);
    }
  };

  // How many of each catalog element the character already owns (stacks included).
  const ownedCounts = useMemo(() => {
    const counts = new Map();
    for (const entry of inventory?.items ?? []) {
      const key = entry.displayElementId ?? entry.itemId;
      counts.set(key, (counts.get(key) ?? 0) + entry.amount);
    }
    return counts;
  }, [inventory]);

  useEffect(() => {
    const handle = window.setTimeout(
      () => setDebouncedSearch(deferredSearch.trim()),
      250,
    );
    return () => window.clearTimeout(handle);
  }, [deferredSearch]);

  useEffect(() => {
    if (!active || !debouncedSearch) return undefined;

    const controller = new AbortController();
    const requestKey = searchResultKey;
    const generation = ++searchRequestGeneration.current;
    api.content
      .elements(
        {
          equipmentOnly: true,
          ...shoppingFilters,
          ruleset,
          characterId: id,
          search: debouncedSearch,
          skip: 0,
          take: 20,
        },
        { signal: controller.signal },
      )
      .then((result) => {
        if (generation !== searchRequestGeneration.current) return;
        setSearchResult({
          key: requestKey,
          page: result,
          error: null,
        });
        setSearchRefreshing(false);
      })
      .catch((caught) => {
        if (
          caught.name !== "AbortError" &&
          generation === searchRequestGeneration.current
        ) {
          setSearchResult((current) => ({
            key: requestKey,
            page: current.key === requestKey ? current.page : null,
            error: caught.message,
          }));
          setSearchRefreshing(false);
        }
      });
    return () => {
      controller.abort();
      if (generation === searchRequestGeneration.current) {
        searchRequestGeneration.current += 1;
      }
    };
  }, [active, debouncedSearch, id, ruleset, searchRequest, searchResultKey, shoppingFilters, detail]);

  useEffect(() => {
    if (!active || !debouncedSearch || libraryRevision === 0) {
      return undefined;
    }
    const request = searchRefreshController.request(
      libraryRevision,
      active,
      () => {
        const generation = ++searchRequestGeneration.current;
        return ensureLibraryRevisionReady(libraryRevision, active)
          .then(() => {
            api.content.clearCache?.();
            return api.content.elements({
              equipmentOnly: true,
              ...shoppingFilters,
              ruleset,
              characterId: id,
              search: debouncedSearch,
              skip: 0,
              take: 20,
            });
          })
          .then((page) => ({ generation, page }));
      },
      searchResultKey,
    );
    if (!request) return undefined;
    let alive = true;
    Promise.resolve().then(() => {
      if (!alive) return;
      setSearchRefreshing(true);
      setSearchRefreshError(null);
    });
    request
      .then((result) => {
        if (
          !alive ||
          result.stale ||
          result.value.generation !== searchRequestGeneration.current
        ) {
          return;
        }
        setSearchResult({
          key: searchResultKey,
          page: result.value.page,
          error: null,
        });
        setSearchRefreshing(false);
      })
      .catch((caught) => {
        if (!alive) return;
        setSearchRefreshing(false);
        setSearchRefreshError(caught.message);
      });
    return () => {
      alive = false;
    };
  }, [
    active,
    debouncedSearch,
    ensureLibraryRevisionReady,
    id,
    searchRefreshAttempt,
    libraryRevision,
    ruleset,
    searchResultKey,
    searchRefreshController,
    shoppingFilters,
  ]);

  useEffect(() => {
    if (!searchOpen) return undefined;
    const closeOnOutsidePress = (event) => {
      if (!searchContainer.current?.contains(event.target)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePress);
    return () =>
      document.removeEventListener("pointerdown", closeOnOutsidePress);
  }, [searchOpen]);

  useEffect(() => {
    if (!active || !activeCategory) return undefined;
    const controller = new AbortController();
    const generation = ++categoryPageRequestGeneration.current;
    /** @type {ContentElementsParams} */
    const params = {
      take: 100,
      skip,
      ruleset: detail?.rulesetMode ?? "all",
      characterId: id,
      ...shoppingFilters,
    };
    if (activeCategory.elementType) params.type = activeCategory.elementType;
    if (activeCategory.equipSetter)
      params.equipSetter = activeCategory.equipSetter;
    if (activeCategory.itemCategory)
      params.itemCategory = activeCategory.itemCategory;
    api.content
      .elements(params, { signal: controller.signal })
      .then((result) => {
        if (generation !== categoryPageRequestGeneration.current) return;
        const total = /** @type {number} */ (result.total);
        if (skip > 0 && skip >= total) {
          const lastPage = Math.max(
            0,
            Math.floor(Math.max(0, total - 1) / params.take) *
              params.take,
          );
          setSkip(lastPage);
          return;
        }
        setPage(result);
      })
      .catch((e) => {
        if (
          e.name !== "AbortError" &&
          generation === categoryPageRequestGeneration.current
        ) {
          setPage(null);
        }
      });
    return () => {
      controller.abort();
      if (generation === categoryPageRequestGeneration.current) {
        categoryPageRequestGeneration.current += 1;
      }
    };
  }, [active, activeCategory, detail, id, skip, shoppingFilters, libraryRevision]);

  // Every return goes through the shell so the sub-tab bar stays put while the
  // catalog is loading, failing or empty.
  const shell = (children, props = {}) => (
    <WorkspaceTabLayout
      className="fcb-equipment-tab"
      bands={band}
      {...props}
      // Above the rail, not inside the content region: the content region is a
      // grid, and a status line dropped into it becomes a cell.
      lead={
        <>
          {notices}
          {props.lead}
        </>
      }
    >
      {children}
      {modals}
    </WorkspaceTabLayout>
  );

  if (categoryError) {
    return shell(
      <EquipmentCategoryError
        message={categoryError}
        onRetry={() => {
          setCategories(null);
          setCategoryError(null);
          setCategoryRequest((request) => request + 1);
        }}
      />,
    );
  }

  if (categories === null)
    return shell(<p className="fcb-empty-copy">Loading equipment categories…</p>);

  if (!activeCategory)
    return shell(
      <p className="fcb-empty-copy">No equipment categories are loaded.</p>,
    );

  const selectCategory = (key) => {
    setCategoryKey(key);
    setSkip(0);
    setBaseItem(null);
    resetPrimaryScroll();
  };

  const catalogOptions = {
    lead: (
        <>
          {categoryRefreshing && (
            <p className="fcb-muted-copy" role="status" aria-live="polite">
              Refreshing equipment…
            </p>
          )}
          {categoryRefreshError && (
            <p className="fcb-alert" role="alert">
              Could not refresh equipment: {categoryRefreshError}{" "}
              <button
                type="button"
                className="fcb-button"
                onClick={() =>
                  setCategoryRefreshAttempt((attempt) => attempt + 1)
                }
              >
                Retry
              </button>
            </p>
          )}
        </>
      ),
      // The rail in both its forms: the select replaces the pill strip on a
      // narrow viewport, and the rule that hides the strip keys on the two
      // being adjacent siblings.
      rail: (
        <>
          <label className="fcb-mobile-category-select">
            <span>Equipment category</span>
            <select
              className="fcb-select"
              value={categoryKey}
              onChange={(event) => selectCategory(event.target.value)}
            >
              {categories.map((category) => (
                <option key={category.key} value={category.key}>
                  {category.label}
                </option>
              ))}
            </select>
          </label>
          <SectionNav
            ariaLabel="Equipment categories"
            className="fcb-equipment-category-nav"
            items={categories.map((cat) => ({
              key: cat.key,
              label: cat.label,
              detail: cat.equipSetter
                ? `Magic · ${cat.equipSetter}`
                : (cat.elementType ?? "Physical equipment"),
            }))}
            activeKey={categoryKey}
            onSelect={selectCategory}
          />
        </>
      ),
    shape: "split",
  };

  return shell(
    <>
        <div className="fcb-editor-primary fcb-equipment-primary min-w-0">
          <section className="fcb-panel fcb-equipment-catalog">
            <div className="fcb-panel-body">
              <div className="fcb-equipment-search">
                <div
                  className="fcb-global-equipment-search"
                  ref={searchContainer}
                >
                  <input
                    type="search"
                    className="fcb-input"
                    aria-label="Search all equipment"
                    aria-controls="fcb-global-equipment-results"
                    aria-expanded={searchOpen && Boolean(search.trim())}
                    placeholder="Search all equipment…"
                    value={search}
                    onFocus={() => {
                      if (search.trim()) setSearchOpen(true);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setSearchOpen(false);
                        event.currentTarget.focus();
                      }
                    }}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setSearchOpen(Boolean(event.target.value.trim()));
                    }}
                  />
                  {searchOpen && search.trim() && (
                    <GlobalEquipmentSearchResults
                      page={activeSearchResult?.page ?? null}
                      loading={
                        search.trim() !== debouncedSearch ||
                        activeSearchResult === null ||
                        activeSearchResult.key !== searchResultKey
                      }
                      refreshing={searchRefreshing}
                      refreshError={searchRefreshError}
                      error={activeSearchResult?.error ?? null}
                      busy={busy}
                      basePending={basePending}
                      ownedCounts={ownedCounts}
                      onInspect={inspectItem}
                      onAdd={addMagicItem}
                      onRetry={() => {
                        setSearchRefreshError(null);
                        setSearchRequest((request) => request + 1);
                      }}
                      onRefreshRetry={() =>
                        setSearchRefreshAttempt((attempt) => attempt + 1)
                      }
                    />
                  )}
                </div>
                {onCustomItem && (
                  <button
                    type="button"
                    className="fcb-button fcb-equipment-custom-button"
                    onClick={onCustomItem}
                    title="Make an item of your own, starting from something in the book"
                  >
                    <Icon name="add" />
                    Custom item
                  </button>
                )}
              </div>
              <div className="fcb-equipment-filters grid grid-cols-2 items-end gap-2 mb-3 lg:grid-cols-5">
                <label className="fcb-field-label">Type
                  <select className="fcb-input block w-full" value={equipmentKind} onChange={event => setEquipmentKind(event.target.value)}>
                    <option value="">All</option>
                    {["Simple weapon", "Martial weapon", "Light armor", "Medium armor", "Heavy armor", "Shield", "Tools", "Musical Instruments"].map(value => <option key={value}>{value}</option>)}
                  </select>
                </label>
                <label className="fcb-field-label">Rarity
                  <select className="fcb-input block w-full" value={rarity} onChange={event => setRarity(event.target.value)}>
                    <option value="">All</option>
                    {["Common", "Uncommon", "Rare", "Very Rare", "Legendary", "Artifact"].map(value => <option key={value}>{value}</option>)}
                  </select>
                </label>
                <label className="fcb-field-label">Proficiency
                  <select className="fcb-input block w-full" value={proficiency} onChange={event => setProficiency(/** @type {"" | "proficient" | "not-proficient"} */ (event.target.value))}>
                    <option value="">All</option>
                    <option value="proficient">Proficient</option>
                    <option value="not-proficient">Not proficient</option>
                  </select>
                </label>
                <ItemSortSelect value={sort} onChange={setSort} />
                <label className="fcb-field-label">Max price (gp)
                  <input type="number" min="0" step="0.01" className="fcb-input block w-full" placeholder="Any price" value={priceCeiling} onChange={event => setPriceCeiling(event.target.value)} />
                </label>
              </div>
              {baseError && <p className="fcb-alert mb-3">{baseError}</p>}
              <div
                className="fcb-scroll-panel fcb-mobile-list-panel fcb-equipment-results rounded border border-[var(--fcb-border-soft)]"
                ref={registerPrimaryScroll}
              >
                <table className="fcb-table fcb-mobile-list-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Source</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {page?.items.map((item) => (
                      <tr
                        key={item.id}
                        className={
                          inspected === item.id
                            ? "fcb-row-inspected"
                            : ""
                        }
                      >
                        <td data-label="Item">
                          <InspectableItemButton
                            elementId={item.id}
                            onInspect={inspectItem}
                            className="block w-full text-left"
                          >
                            <EquipmentName item={item} />
                            {customItemIds?.has(item.id) && <CustomBadge />}
                            {ownedCounts.has(item.id) && (
                              <span className="fcb-owned-badge">
                                ×{ownedCounts.get(item.id)} owned
                              </span>
                            )}
                          </InspectableItemButton>
                          <EquipmentSummary item={item} />
                        </td>
                        <td
                          className="text-xs text-[var(--fcb-text-muted)]"
                          data-label="Source"
                        >
                          {sourceLabel(item.source)}
                        </td>
                        <td
                          className="text-right fcb-mobile-list-actions"
                          data-label="Actions"
                        >
                          <span className="inline-flex items-center justify-end gap-1">
                            <InformationButton
                              elementId={item.id}
                              label={item.name}
                              onInspect={inspectItem}
                            />
                            <button
                              disabled={busy || Boolean(basePending)}
                              aria-label={`Add ${item.name}`}
                              onClick={() =>
                                needsBase ? addMagicItem(item) : onAdd(item, 1)
                              }
                              className="fcb-button"
                            >
                              <Icon name="add" />
                              {basePending === item.id ? "Adding…" : "Add"}
                            </button>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {page && page.total > 100 && (
                <div className="fcb-toolbar mt-3 text-sm text-[var(--fcb-text-muted)]">
                  <button
                    disabled={skip === 0}
                    onClick={() => setSkip(Math.max(0, skip - 100))}
                    className="fcb-button"
                  >
                    Prev
                  </button>
                  {skip + 1}-{Math.min(skip + 100, page.total)} of {page.total}
                  <button
                    disabled={skip + 100 >= page.total}
                    onClick={() => setSkip(skip + 100)}
                    className="fcb-button"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>

        {showBaseSelector ? (
          <div className="fcb-equipment-details">
            <BaseSelector
              key={baseItem.id}
              item={baseItem}
              slot={baseSlot}
              busy={busy}
              onAdd={async (...args) => {
                await onAdd(...args);
                setBaseItem(null);
              }}
            />
            <DescriptionPanel
              {...descriptionPanelProps}
              elementId={inspected}
              placeholder={`Select a magic ${baseSlot ?? "item"}`}
              returnLabel="Back to equipment"
              detailsLabel="Equipment details"
            />
          </div>
        ) : (
          <DescriptionPanel
            {...descriptionPanelProps}
            elementId={inspected}
            placeholder="Equipment"
            returnLabel="Back to equipment"
            detailsLabel="Equipment details"
          />
        )}
    </>,
    catalogOptions,
  );
}

/** @typedef {"name" | "source"} ItemSort */

/** @type {{ value: ItemSort, label: string }[]} */
export const ITEM_SORT_OPTIONS = [
  { value: "name", label: "Name" },
  { value: "source", label: "Source" },
];

/** The order of the add-item list. The engine sorts before it pages, so a pick applies to every page. */
/** @param {{ value: ItemSort, onChange: (value: ItemSort) => void }} props */
export function ItemSortSelect({ value, onChange }) {
  return (
    <label className="fcb-field-label">Sort by
      <select data-testid="item-sort" className="fcb-input block w-full" value={value} onChange={event => onChange(/** @type {ItemSort} */ (event.target.value))}>
        {ITEM_SORT_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}

export function GlobalEquipmentSearchResults({
  page,
  loading,
  refreshing = false,
  refreshError = null,
  error,
  busy,
  basePending,
  ownedCounts,
  onInspect,
  onAdd,
  onRetry,
  onRefreshRetry,
}) {
  return (
    <div
      id="fcb-global-equipment-results"
      className="fcb-global-equipment-results"
      role="region"
      aria-label="Global equipment search results"
    >
      {refreshing && (
        <p className="fcb-global-equipment-status" role="status">
          Refreshing equipment…
        </p>
      )}
      {refreshError && (
        <div className="fcb-global-equipment-status" role="alert">
          <p>Could not refresh equipment: {refreshError}</p>
          <button
            type="button"
            className="fcb-button mt-2"
            onClick={onRefreshRetry}
          >
            Retry
          </button>
        </div>
      )}
      {loading && (
        <p className="fcb-global-equipment-status" role="status">
          Searching all equipment…
        </p>
      )}
      {!page && error ? (
        <div className="fcb-global-equipment-status" role="alert">
          <p>{error}</p>
          <button
            type="button"
            className="fcb-button mt-2"
            onClick={onRetry}
          >
            Retry
          </button>
        </div>
      ) : !page ? null : page?.items?.length ? (
        <>
          <ul className="fcb-global-equipment-list" role="list">
            {page.items.map((item) => (
              <li key={item.id} className="fcb-global-equipment-result">
                <div className="fcb-global-equipment-copy">
                  <InspectableItemButton
                    elementId={item.id}
                    onInspect={onInspect}
                    className="fcb-global-equipment-name"
                  >
                    <EquipmentName item={item} />
                    {ownedCounts.has(item.id) && (
                      <span className="fcb-owned-badge">
                        ×{ownedCounts.get(item.id)} owned
                      </span>
                    )}
                  </InspectableItemButton>
                  <EquipmentSummary item={item} />
                  <span className="fcb-global-equipment-source">
                    {sourceLabel(item.source)}
                  </span>
                </div>
                <span className="fcb-global-equipment-actions">
                  <InformationButton
                    elementId={item.id}
                    label={item.name}
                    onInspect={onInspect}
                  />
                  <button
                    type="button"
                    className="fcb-button"
                    aria-label={`Add ${item.name}`}
                    disabled={busy || Boolean(basePending)}
                    onClick={() => onAdd(item)}
                  >
                    <Icon name="add" />
                    {basePending === item.id ? "Adding…" : "Add"}
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {page.total > page.items.length && (
            <p className="fcb-global-equipment-limit">
              {page.total} matches. Refine your search to see fewer results.
            </p>
          )}
        </>
      ) : (
        <p className="fcb-global-equipment-status" role="status">
          No equipment matches that name.
        </p>
      )}
    </div>
  );
}

// The Magic Weapons / Magic Armor base-item picker: it adds the magic item as an
// adorner on the chosen base (so "+1 weapon" becomes
// "+1 Longsword"). Only shown when there is a real choice — the catalog adds single-base
// and baseless items directly. Keyed by item id, so state resets per item.
function BaseSelector({ item, slot, busy, onAdd }) {
  const options = item.options;
  const [baseId, setBaseId] = useState(() => options[0]?.id ?? "");
  const label = slot === "weapon" ? "weapon" : "armor";
  const baseLabel = (option) => (option ? baseOptionLabel(option, options) : null);

  return (
    <section className="fcb-panel">
      <header className="fcb-panel-header">
        <div>
          <h2 className="fcb-panel-title">Base {label}</h2>
          <p className="fcb-panel-subtitle">
            Choose the base {label} {item.name} enhances.
          </p>
        </div>
      </header>
      <div className="fcb-panel-body">
        <label className="fcb-field-label block">
          Base {label} ({options.length})
          <select
            className="fcb-input mt-1 block w-full"
            value={baseId}
            onChange={(e) => setBaseId(e.target.value)}
          >
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {baseOptionLabel(o, options)} — {o.equipmentKind ?? o.category} · {o.displayPrice}
              </option>
            ))}
          </select>
        </label>
        <EquipmentSummary item={options.find(option => option.id === baseId) ?? {}} />
        <button
          className="fcb-button fcb-button-primary mt-3"
          disabled={busy || !baseId}
          onClick={() =>
            onAdd(
              item,
              1,
              baseId,
              baseLabel(options.find((o) => o.id === baseId)),
            )
          }
        >
          <Icon name="add" />
          Add to inventory
        </button>
      </div>
    </section>
  );
}

function Inventory({
  band,
  notices,
  modals,
  inventory,
  busy,
  flashIds,
  onEquip,
  onSetItemAmount,
  onSetStorage,
  onAttune,
  onSetPresentation,
  onExtract,
  onRemove,
  onAddAttack,
  onSetCoins,
  onInspect,
  inspected,
  customEntryOf,
  onEditCustom,
  onRename,
  onAddGear,
}) {
  const { registerPrimaryScroll, registerDetailsScroll } = useWorkspace();
  // The record behind the description panel, so it can read under the record's own name.
  const [inspectedRecord, setInspectedRecord] = useState(null);
  const [coinDraft, setCoinDraft] = useState({});
  const [gearName, setGearName] = useState("");
  const [gearAmount, setGearAmount] = useState(1);
  const coins = { ...inventory.coins, ...coinDraft };
  const inspectRecord = (item, elementId, target) => {
    setInspectedRecord(item.identifier);
    inspectItem(elementId, target);
  };
  const describedRecord =
    (inventory.items ?? []).find(
      (item) => item.identifier === inspectedRecord && (item.displayElementId ?? item.itemId) === inspected,
    ) ?? null;
  const describedEntry = describedRecord ? (customEntryOf?.(describedRecord) ?? null) : null;
  const { inspect: inspectItem, descriptionPanelProps } =
    useMobileDescriptionNavigation({
      onInspect,
      registerDetailsScroll,
    });

  return (
    <WorkspaceTabLayout
      className="fcb-equipment-tab"
      bands={band}
      lead={notices}
      shape="two-panel"
    >
      {/* The panel clips to its radius and the region inside it scrolls: a
          scrollbar is painted on the border box, so a rounded panel that
          scrolls itself loses the radius down its scrollbar edge. */}
      <section className="fcb-panel fcb-inventory-primary">
        <header className="fcb-panel-header">
          <div>
            <h2 className="fcb-panel-title">Inventory</h2>
            <div className="fcb-toolbar mt-2">
              <span className="fcb-stat-pill">
                Attuned{" "}
                <strong>
                  {inventory.attunedItemCount}/{inventory.maxAttunedItemCount}
                </strong>
              </span>
              <span className="fcb-stat-pill">
                Carried <strong>{inventory.equipmentWeight} lb</strong>
              </span>
            </div>
          </div>
        </header>
        <div className="fcb-panel-body fcb-inventory-body">
          {/* The scroll region is inset by the body's padding, so its
              scrollbar never reaches the panel's rounded corners. */}
          <div className="fcb-inventory-scroll" ref={registerPrimaryScroll}>
          {onAddGear && (
            <form
              className="fcb-inventory-quick-gear"
              aria-label="Add a simple item"
              onSubmit={(event) => {
                event.preventDefault();
                if (gearName.trim() === "") return;
                void Promise.resolve(onAddGear(gearName, gearAmount)).then(() => {
                  setGearName("");
                  setGearAmount(1);
                });
              }}
            >
              <span className="fcb-field-label">Add a simple item</span>
              <input
                className="fcb-input"
                aria-label="Item name"
                placeholder="Signal whistle"
                value={gearName}
                onChange={(event) => setGearName(event.target.value)}
              />
              <input
                type="number"
                min={1}
                max={MAX_ITEM_AMOUNT}
                className="fcb-input fcb-inventory-quick-gear-amount"
                aria-label="Gear quantity"
                value={gearAmount}
                onChange={(event) =>
                  setGearAmount(
                    Math.min(MAX_ITEM_AMOUNT, Math.max(1, parseInt(event.target.value, 10) || 1)),
                  )
                }
              />
              <button
                type="submit"
                className="fcb-button"
                disabled={busy || gearName.trim() === ""}
              >
                <Icon name="add" />
                Add
              </button>
            </form>
          )}
          <div className="rounded border border-[var(--fcb-border-soft)]">
            <table className="fcb-table fcb-inventory-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  <th>Equipped</th>
                  <th>Storage</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {inventory.items.map((item) => (
                  <tr
                    key={item.identifier}
                    className={`${flashIds.has(item.identifier) ? "is-flash" : ""} ${inspected === (item.displayElementId ?? item.itemId) ? "fcb-row-inspected" : ""}`}
                  >
                    <td data-label="Item">
                      <div className="fcb-inventory-item-header">
                        <InspectableItemButton
                          elementId={item.displayElementId ?? item.itemId}
                          onInspect={(elementId, target) => inspectRecord(item, elementId, target)}
                          className="fcb-inventory-item-name text-left"
                        >
                          <EquipmentName item={item} />
                          {item.isCustom && <CustomBadge />}
                          <span className="fcb-inventory-item-type ml-2 text-xs text-[var(--fcb-text-faint)]">
                            {item.type}
                          </span>
                        </InspectableItemButton>
                        <span className="fcb-inventory-desktop-info">
                          <InformationButton
                            elementId={item.displayElementId ?? item.itemId}
                            label={item.name}
                            onInspect={(elementId, target) => inspectRecord(item, elementId, target)}
                            className="fcb-inventory-info"
                          />
                        </span>
                        <span className="fcb-inventory-mobile-actions">
                          <InformationButton
                            elementId={item.displayElementId ?? item.itemId}
                            label={item.name}
                            onInspect={(elementId, target) => inspectRecord(item, elementId, target)}
                            className="fcb-inventory-info"
                          />
                          <InventoryActionButtons
                            item={item}
                            busy={busy}
                            onEquip={onEquip}
                            onAttune={onAttune}
                            onExtract={onExtract}
                            onRemove={onRemove}
                            onAddAttack={onAddAttack}
                            onSetPresentation={onSetPresentation}
                            customEntry={customEntryOf?.(item) ?? null}
                            onEditCustom={onEditCustom}
                            onRename={onRename}
                            variant="mobile"
                          />
                        </span>
                      </div>
                      <RecordNames item={item} />
                      <EquipmentSummary item={item} />
                      {item.notes ? (
                        <div className="text-xs italic text-[var(--fcb-text-faint)]">
                          {item.notes}
                        </div>
                      ) : null}
                    </td>
                    <td data-label="Qty">
                      <QuantityStepper
                        amount={item.amount}
                        label={item.name}
                        busy={busy}
                        onDecrease={() =>
                          onSetItemAmount(item.identifier, item.amount - 1)
                        }
                        onIncrease={() =>
                          onSetItemAmount(item.identifier, item.amount + 1)
                        }
                      />
                    </td>
                    <td
                      className={`text-xs${item.isEquipped ? " fcb-inventory-is-equipped" : item.isEquippable ? " fcb-inventory-unequipped" : " fcb-inventory-cannot-equip"}`}
                      data-label="Equipped"
                    >
                      {item.isEquipped ? (
                        <span className="fcb-success-note">
                          {item.equippedLocation}
                        </span>
                      ) : (
                        <span className="text-[var(--fcb-text-faint)]">
                          —
                        </span>
                      )}
                    </td>
                    <td className="text-xs" data-label="Storage">
                      <select
                        className="fcb-input fcb-inventory-storage-select"
                        aria-label={`Storage for ${item.name}`}
                        value={item.storage ?? ""}
                        disabled={busy}
                        onChange={(e) =>
                          onSetStorage(item, e.target.value || null)
                        }
                      >
                        <option value="">Carried</option>
                        {(inventory.storages ?? [])
                          .filter((name) => name !== "")
                          .map((name, index) => (
                            <option key={`${name}-${index}`} value={name}>
                              {name}
                            </option>
                          ))}
                      </select>
                    </td>
                    <td
                      className="fcb-inventory-desktop-actions text-right text-xs"
                      data-label="Actions"
                    >
                      <InventoryActionButtons
                        item={item}
                        busy={busy}
                        onEquip={onEquip}
                        onAttune={onAttune}
                        onSetPresentation={onSetPresentation}
                        onExtract={onExtract}
                        onRemove={onRemove}
                        onAddAttack={onAddAttack}
                        customEntry={customEntryOf?.(item) ?? null}
                        onEditCustom={onEditCustom}
                        onRename={onRename}
                        variant="desktop"
                      />
                    </td>
                  </tr>
                ))}
                {inventory.items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-[var(--fcb-text-faint)]">
                      Inventory is empty - add gear from the Equipment catalog.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Coins: one slim closed row that shows what the character carries; opening it gives
              the five amounts on one line (two on a phone) and a standard Apply, which writes all
              five and clears what was typed. Enter in any field applies too. */}
          <Disclosure
            className="mt-4 fcb-inventory-coins"
            data-testid="inventory-coins"
            summary={
              <>
                <span className="fcb-inventory-coins-title">Manage coins</span>
                <span className="fcb-inventory-coin-totals" data-testid="coin-totals">
                  {COIN_KINDS.some(([key]) => (inventory.coins?.[key] ?? 0) > 0) ? (
                    COIN_KINDS.filter(([key]) => (inventory.coins?.[key] ?? 0) > 0).map(([key, label]) => (
                      <span key={key} className="fcb-meta-pill">
                        <strong>{inventory.coins[key]}</strong> {label}
                      </span>
                    ))
                  ) : (
                    <span className="fcb-muted-copy">No coins</span>
                  )}
                </span>
              </>
            }
          >
            <form
              className="fcb-inventory-coin-grid"
              onSubmit={(event) => {
                event.preventDefault();
                if (busy) return;
                Promise.resolve(onSetCoins(coins)).then(() => setCoinDraft({}));
              }}
            >
              {COIN_KINDS.map(([key, label, name]) => (
                <label key={key} className="fcb-field-label fcb-inventory-coin-field" title={name}>
                  <span>{label}</span>
                  <input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    aria-label={`${name} (${label})`}
                    className="fcb-input fcb-inventory-coin-input"
                    value={coins[key]}
                    onChange={(e) =>
                      setCoinDraft((draft) => ({
                        ...draft,
                        [key]: parseInt(e.target.value, 10) || 0,
                      }))
                    }
                  />
                </label>
              ))}
              <button
                type="submit"
                disabled={busy}
                className="fcb-button fcb-button-primary fcb-inventory-coin-apply"
              >
                Apply
              </button>
            </form>
          </Disclosure>
          </div>
        </div>
      </section>

      <DescriptionPanel
        {...descriptionPanelProps}
        elementId={inspected}
        placeholder="Inventory"
        returnLabel="Back to inventory"
        detailsLabel="Inventory item details"
        title={describedRecord?.customName ? describedRecord.name : undefined}
        renamedFrom={describedRecord?.customName ? describedRecord.defaultName : undefined}
        fallbackContent={describedEntry ? customItemText(describedEntry.draft) : undefined}
      />
      {modals}
    </WorkspaceTabLayout>
  );
}

// The stepper's ceiling: a guardrail, not a rule. The engine accepts any
// positive integer, but a 4-digit stack is a typo long before it is a wish.
export const MAX_ITEM_AMOUNT = 999;

// The Qty cell's inline stepper. Minus stops at 1: removing the record is the
// Delete action's job, so a fast clicker cannot delete a stack by accident.
export function QuantityStepper({
  amount,
  label,
  busy,
  onDecrease,
  onIncrease,
}) {
  return (
    <span className="fcb-inventory-qty">
      <button
        type="button"
        className="fcb-inventory-qty-button"
        aria-label={`Decrease ${label} quantity`}
        title="Decrease quantity"
        disabled={busy || amount <= 1}
        onClick={onDecrease}
      >
        <Icon name="remove" className="fcb-inventory-qty-icon" />
      </button>
      <span className="fcb-inventory-qty-value tabular-nums">{amount}</span>
      <button
        type="button"
        className="fcb-inventory-qty-button"
        aria-label={`Increase ${label} quantity`}
        title="Increase quantity"
        disabled={busy || amount >= MAX_ITEM_AMOUNT}
        onClick={onIncrease}
      >
        <Icon name="add" className="fcb-inventory-qty-icon" />
      </button>
    </span>
  );
}

export function InventoryActionButtons({
  item,
  busy,
  onEquip,
  onAttune,
  onSetPresentation,
  onExtract,
  onRemove,
  onAddAttack,
  customEntry = null,
  onEditCustom,
  onRename,
  variant,
}) {
  // The narrow card keeps the everyday actions as small icons and moves the rest (the sheet
  // choices, Edit and Rename / notes) into one overflow menu, so the row stays on one line.
  const compact = variant === "mobile";
  return (
    <span
      className={`fcb-inventory-actions fcb-inventory-actions--${variant}`}
    >
      {item.isEquippable &&
        !item.isEquipped &&
        equipLocationsFor(item).map((location) => (
          <ActionButton
            key={location}
            label={EQUIP_ACTION_LABELS[location] ?? "Equip"}
            icon={EQUIP_ACTION_ICONS[location] ?? "armor"}
            disabled={busy}
            onClick={() => onEquip(item.identifier, location)}
          />
        ))}
      {item.isEquipped && (
        <ActionButton
          // A worn item occupies no slot, so there is nothing to unequip from:
          // the action is taking it off.
          label={item.equippedLocation === null ? "Remove" : "Unequip"}
          icon="unequip"
          disabled={busy}
          onClick={() => onEquip(item.identifier, "none")}
        />
      )}
      {item.isAttunable && (
        <ActionButton
          label={item.isAttuned ? "Unattune" : "Attune"}
          icon={item.isAttuned ? "unattune" : "attune"}
          disabled={busy}
          onClick={() => onAttune(item.identifier, !item.isAttuned)}
        />
      )}
      {!compact && onSetPresentation && (
        <ItemPresentationButtons
          item={item}
          busy={busy}
          onSetPresentation={onSetPresentation}
        />
      )}
      {item.isExtractable && (
        <ActionButton
          label="Extract"
          icon="extract"
          disabled={busy}
          onClick={() => onExtract(item)}
        />
      )}
      {item.type === "Weapon" && !item.hasAttackRow && onAddAttack && (
        <ActionButton
          label="Add attack"
          icon="add"
          disabled={busy}
          onClick={() => onAddAttack(item.identifier)}
        />
      )}
      {!compact && customEntry && onEditCustom && (
        <ActionButton
          label="Edit"
          ariaLabel={`Edit ${item.name}`}
          icon="edit"
          disabled={busy}
          onClick={() => onEditCustom(customEntry)}
        />
      )}
      {!compact && onRename && (
        <ActionButton
          label="Rename / notes"
          ariaLabel={`Rename / notes for ${item.name}`}
          icon="rename"
          disabled={busy}
          onClick={() => onRename(item)}
        />
      )}
      {compact && (
        <InventoryMoreMenu
          item={item}
          busy={busy}
          onSetPresentation={onSetPresentation}
          customEntry={customEntry}
          onEditCustom={onEditCustom}
          onRename={onRename}
        />
      )}
      <ActionButton
        label="Delete"
        icon="delete"
        disabled={busy}
        onClick={() => onRemove(item.identifier)}
      />
    </span>
  );
}

// The narrow card's overflow: what a record prints on the sheet, Edit and Rename / notes. It is a
// disclosure of ordinary buttons (not an application menu), so Tab and screen readers work as they
// do everywhere else: opening it moves focus to its first button, Escape or Tab-ing out closes it and
// returns focus to "More", and scrolling or resizing closes it rather than leaving it adrift. It is
// placed against the viewport, so the scrolling inventory never clips it.
function InventoryMoreMenu({ item, busy, onSetPresentation, customEntry, onEditCustom, onRename }) {
  const [place, setPlace] = useState(null);
  const root = useRef(null);
  const trigger = useRef(null);
  const panel = useRef(null);
  const panelId = useId();
  const close = useCallback((refocus = false) => {
    setPlace(null);
    if (refocus) trigger.current?.focus();
  }, []);
  useEffect(() => {
    if (!place) return undefined;
    panel.current?.querySelector("button:not(:disabled)")?.focus();
    const onDown = (event) => {
      if (root.current && !root.current.contains(event.target)) close();
    };
    const onKey = (event) => {
      if (event.key === "Escape") close(true);
    };
    // Scrolling the page or the inventory would leave a fixed panel beside the wrong row.
    const onMove = (event) => {
      if (panel.current && event.target instanceof Node && panel.current.contains(event.target)) return;
      close();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [place, close]);
  const hasEdit = customEntry && onEditCustom;
  if (!onSetPresentation && !hasEdit && !onRename) return null;
  const toggle = (event) => {
    if (place) return close();
    const box = event.currentTarget.getBoundingClientRect();
    const below = window.innerHeight - box.bottom;
    setPlace({
      right: Math.max(8, window.innerWidth - box.right),
      ...(below > 220 ? { top: box.bottom + 4 } : { bottom: window.innerHeight - box.top + 4 }),
    });
  };
  const run = (action) => () => {
    close(true);
    action();
  };
  return (
    <span
      className="fcb-inventory-more"
      ref={root}
      onBlur={(event) => {
        // Tab-ing past the last button (or back past "More") closes the panel.
        if (place && !root.current?.contains(event.relatedTarget)) close();
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label={`More actions for ${item.name}`}
        title={`More actions for ${item.name}`}
        aria-expanded={place !== null}
        aria-controls={place ? panelId : undefined}
        className="fcb-button fcb-inventory-action-button px-2 py-1 text-xs"
        disabled={busy}
        onClick={toggle}
      >
        <Icon name="more" className="fcb-inventory-action-icon" />
        <span className="fcb-inventory-action-label">More</span>
      </button>
      {place && (
        <div id={panelId} ref={panel} role="group" className="fcb-inventory-more-list" style={place} aria-label={`More actions for ${item.name}`}>
          {onSetPresentation && (
            <>
              <button
                type="button"
                aria-pressed={item.card === true}
                aria-label={`Card for ${item.name}`}
                title="Print a card for it on the sheet's card pages"
                className="fcb-inventory-more-item"
                disabled={busy}
                onClick={() => onSetPresentation(item.identifier, { card: item.card !== true })}
              >
                <Icon name="card" className="fcb-inventory-more-icon" />
                Card
                {item.card === true && <Icon name="check" className="fcb-inventory-more-check" />}
              </button>
              <button
                type="button"
                aria-pressed={item.sidebar === true}
                aria-label={`Sheet notes for ${item.name}`}
                title="Print its description in the sheet's inventory notes"
                className="fcb-inventory-more-item"
                disabled={busy}
                onClick={() => onSetPresentation(item.identifier, { sidebar: item.sidebar !== true })}
              >
                <Icon name="notes" className="fcb-inventory-more-icon" />
                Sheet notes
                {item.sidebar === true && <Icon name="check" className="fcb-inventory-more-check" />}
              </button>
            </>
          )}
          {hasEdit && (
            <button
              type="button"
              aria-label={`Edit ${item.name}`}
              className="fcb-inventory-more-item"
              disabled={busy}
              onClick={run(() => onEditCustom(customEntry))}
            >
              <Icon name="edit" className="fcb-inventory-more-icon" />
              Edit
            </button>
          )}
          {onRename && (
            <button
              type="button"
              aria-label={`Rename / notes for ${item.name}`}
              className="fcb-inventory-more-item"
              disabled={busy}
              onClick={run(() => onRename(item))}
            >
              <Icon name="rename" className="fcb-inventory-more-icon" />
              Rename / notes
            </button>
          )}
        </div>
      )}
    </span>
  );
}

// The names a record answers to besides the one it prints: the item's own name under a custom
// one, and the base a magic layer sits on ("Frostbite" over "Longsword").
export function RecordNames({ item }) {
  const names = [];
  if (item.customName) names.push(item.defaultName);
  if (item.baseName && item.baseName !== item.name && item.baseName !== item.defaultName) {
    names.push(item.baseName);
  }
  if (names.length === 0) return null;
  return (
    <div className="fcb-inventory-record-names text-xs text-[var(--fcb-text-muted)]">
      {names.join(" · ")}
    </div>
  );
}

// What the printed sheet does with a record: an item card on the card pages,
// and its description in the equipment page's inventory notes. Each is a
// toggle, so the pressed state is the record's current choice.
function ItemPresentationButtons({ item, busy, onSetPresentation }) {
  return (
    <>
      <ActionButton
        label="Card"
        ariaLabel={`Card for ${item.name}`}
        title="Print a card for it on the sheet's card pages"
        icon="card"
        aria-pressed={item.card === true}
        disabled={busy}
        onClick={() =>
          onSetPresentation(item.identifier, { card: item.card !== true })
        }
      />
      <ActionButton
        label="Sheet notes"
        ariaLabel={`Sheet notes for ${item.name}`}
        title="Print its description in the sheet's inventory notes"
        icon="notes"
        aria-pressed={item.sidebar === true}
        disabled={busy}
        onClick={() =>
          onSetPresentation(item.identifier, {
            sidebar: item.sidebar !== true,
          })
        }
      />
    </>
  );
}

export function ExtractEquipmentModal({ item, busy, onClose, onConfirm }) {
  const contents = item?.extractableContents ?? [];
  const extras = item?.extractableExtras ?? { gold: 0, items: [], choices: [] };
  const [selections, setSelections] = useState({});
  useEffect(() => {
    setSelections({});
  }, [item]);
  const close = () => {
    if (!busy) onClose();
  };
  const setChoice = (label, value) =>
    setSelections((current) => ({ ...current, [label]: value }));
  // Unset choices stay manual (the engine skips them); only real picks travel.
  const chosen = Object.fromEntries(
    Object.entries(selections).filter(([, value]) => value !== ""),
  );

  return (
    <Modal
      open={Boolean(item)}
      title="Extract pack contents"
      onClose={close}
    >
      <p>
        Extracting <strong>{item?.name}</strong> removes one pack and adds these
        items to your inventory:
      </p>
      <ul className="divide-y divide-[var(--fcb-border-soft)] rounded border border-[var(--fcb-border-soft)]">
        {contents.map((content) => (
          <li
            key={content.itemId}
            className="flex items-center justify-between gap-4 px-3 py-2"
          >
            <span>{content.name}</span>
            <strong className="tabular-nums">×{content.amount}</strong>
          </li>
        ))}
      </ul>
      {(extras.items.length > 0 || extras.gold > 0) && (
        <div className="mt-4">
          <p className="mb-2 text-sm font-medium">Also added automatically:</p>
          <ul className="divide-y divide-[var(--fcb-border-soft)] rounded border border-[var(--fcb-border-soft)]">
            {extras.items.map((extra) => (
              <li
                key={extra.itemId}
                className="flex items-center justify-between gap-4 px-3 py-2"
              >
                <span>{extra.name}</span>
                <strong className="tabular-nums">×{extra.amount}</strong>
              </li>
            ))}
            {extras.gold > 0 && (
              <li className="flex items-center justify-between gap-4 px-3 py-2">
                <span>Gold</span>
                <strong className="tabular-nums">+{extras.gold} GP</strong>
              </li>
            )}
          </ul>
        </div>
      )}
      {extras.choices.map((choice) => (
        <label key={choice.label} className="mt-4 block text-sm">
          <span className="mb-1 block font-medium">{choice.label}</span>
          <select
            className="fcb-select"
            value={selections[choice.label] ?? ""}
            disabled={busy}
            onChange={(event) => setChoice(choice.label, event.target.value)}
          >
            <option value="">Choose later (add manually)</option>
            {choice.candidates.map((candidate) => (
              <option key={candidate.itemId} value={candidate.itemId}>
                {candidate.name}
              </option>
            ))}
          </select>
        </label>
      ))}
      <div className="fcb-toolbar mt-4 justify-end">
        <button
          type="button"
          className="fcb-button"
          disabled={busy}
          onClick={close}
        >
          Cancel
        </button>
        <button
          type="button"
          className="fcb-button fcb-button-primary"
          disabled={busy}
          onClick={() => onConfirm(item, chosen)}
        >
          {busy ? "Extracting…" : "Extract"}
        </button>
      </div>
    </Modal>
  );
}

export function StowQuantityModal({ move, busy, onClose, onConfirm }) {
  const item = move?.item ?? null;
  const maximum = item?.amount ?? 1;
  const [amount, setAmount] = useState(maximum);
  useEffect(() => {
    setAmount(maximum);
  }, [move, maximum]);

  const close = () => {
    if (!busy) onClose();
  };
  const nudge = (delta) =>
    setAmount((current) => Math.min(maximum, Math.max(1, current + delta)));
  const setDraft = (raw) => {
    const parsed = Number.parseInt(raw, 10);
    setAmount(
      Number.isInteger(parsed) ? Math.min(maximum, Math.max(1, parsed)) : 1,
    );
  };
  const destination = move?.storage ?? "";

  return (
    <Modal
      open={Boolean(move)}
      title={destination ? "Stow items" : "Return items to inventory"}
      onClose={close}
    >
      {item ? (
        <>
          <p>
            <strong>{item.name}</strong> has {item.amount} in this stack.{" "}
            {destination ? (
              <>
                How many do you stow in <strong>{destination}</strong>?
              </>
            ) : (
              "How many do you return to your inventory?"
            )}
          </p>
          <div className="fcb-stow-quantity">
            <button
              type="button"
              className="fcb-button fcb-stow-quantity-button"
              aria-label="Fewer"
              disabled={busy || amount <= 1}
              onClick={() => nudge(-1)}
            >
              <Icon name="remove" className="fcb-stow-quantity-icon" />
            </button>
            <input
              type="number"
              min={1}
              max={maximum}
              className="fcb-input fcb-stow-quantity-input tabular-nums"
              aria-label={`Quantity of ${item.name} to move`}
              disabled={busy}
              value={amount}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button
              type="button"
              className="fcb-button fcb-stow-quantity-button"
              aria-label="More"
              disabled={busy || amount >= maximum}
              onClick={() => nudge(1)}
            >
              <Icon name="add" className="fcb-stow-quantity-icon" />
            </button>
          </div>
          <div className="fcb-toolbar mt-4 justify-end">
            <button
              type="button"
              className="fcb-button"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="button"
              className="fcb-button fcb-button-primary"
              disabled={busy}
              onClick={() => onConfirm(amount)}
            >
              {busy ? "Moving…" : destination ? `Stow ${amount}` : `Return ${amount}`}
            </button>
          </div>
        </>
      ) : null}
    </Modal>
  );
}

/** @param {{ label: string, ariaLabel?: string, icon: string, title?: string } & import('react').ButtonHTMLAttributes<HTMLButtonElement>} props */
function ActionButton({ label, ariaLabel, icon, title, ...props }) {
  return (
    <button
      type="button"
      {...props}
      aria-label={ariaLabel ?? label}
      title={title ?? ariaLabel ?? label}
      className="fcb-button fcb-inventory-action-button px-2 py-1 text-xs"
    >
      <Icon name={icon} className="fcb-inventory-action-icon" />
      <span className="fcb-inventory-action-label">{label}</span>
    </button>
  );
}

function EquipmentName({ item }) {
  return item.isProficient ? <strong><em>{item.name}</em></strong> : <span className="font-semibold">{item.name}</span>;
}

function EquipmentSummary({ item }) {
  const status = {
    proficient: "Proficient",
    "not-proficient": "Not proficient",
    "base-dependent": "Depends on base item",
    unknown: "Proficiency unknown",
  }[item.proficiencyStatus];
  return <div className="text-xs text-[var(--fcb-text-muted)] mt-1">
    {[item.equipmentKind ?? item.category, item.displayPrice ?? "Not listed", item.rarity].filter(Boolean).join(" · ")}
    {status && <span aria-label={`Proficiency: ${status}`}> · {status}</span>}
  </div>;
}
