/**
 * Requirement reconciliation over an already-built character.
 *
 * Registering an element materialises the `<select>` wrappers and `<grant>`
 * targets its rules make eligible *at that moment* (`registerElement`). A great
 * deal of corpus content, though, gates those rules on marker elements that
 * something else registers later: a 2024 background grants
 * `ID_INTERNAL_GRANTS_BACKGROUND_ASI`, which is what switches off a race's own
 * ability-score choice, and Tasha's `ID_WOTC_TCOE_OPTION_CUSTOMIZED_LANGUAGE`
 * swaps a race's fixed language grants for a pick list. Whichever order the
 * player works in, those decisions have to be revisited whenever the set of
 * registered ids moves.
 *
 * `reconcileRegistrationRules` is that revisit: one sweep finds every rule whose
 * `requirements` no longer agree with the document and returns the edits that
 * bring it back in line. The service runs it after each registering mutation
 * and repeats to a fixpoint.
 *
 * Two deliberate limits keep the sweep clear of machinery that already owns its
 * own bookkeeping:
 *
 * - only rules carrying a `requirements` expression, or a grant gated on a
 *   switch. A rule with neither can never change its mind, so there is nothing
 *   to reconcile and nothing to disturb.
 * - the level planner owns level-gated grants and the class and level
 *   containers' own progression. A conditional choice nested on a feature
 *   can come and go long after that level, so the sweep owns it instead.
 */

import type { ElementLibrary } from "../content/library.js";
import type { CharacterState, RegisteredElement } from "../character/state.js";
import type { Dnd5eDocument } from "../dnd5e/document.js";
import type { GrantRule, ParsedElement, Rule, SelectRule } from "../content/parser.js";
import { registrationCount } from "../character/registration-count.js";
import { engineError } from "../errors.js";
import { nestedInsertEdits, planElementsCountEdits, planSumReplaceEdits } from "../progression/leveling.js";
import { grantSwitchOpen } from "../custom/switch-gate.js";
import { evaluateRequirements, type RequirementContext } from "./expr.js";
import {
  ENGINE_INTERNAL_ELEMENTS,
  createRegistrationContext,
  grantEligible,
  hasSelectionChecksum,
  matchesSupports,
  nodeByPath,
  registerDefaultCompanion,
  registerElement,
  removeNodeEdit,
  resolveElementType,
  resolveGrant,
  selectEligible,
  selectionRuleChecksum,
  subtreeIds,
  type RawEdit,
  type TreeNode,
  type WrapperNode,
} from "./selection.js";

/** One rule the sweep switched on or off, for diagnostics and tests. */
export interface RuleFlip {
  kind: "select-added" | "select-removed" | "grant-added" | "grant-removed";
  /** The element whose rule flipped. */
  ownerId: string;
  /** Wrapper checksum for selects, granted element id for grants. */
  key: string;
}

export interface RuleReconcileResult {
  edits: RawEdit[];
  changed: boolean;
  flips: RuleFlip[];
}

const NOTHING: RuleReconcileResult = { edits: [], changed: false, flips: [] };

/**
 * True when a rule is in scope for reconciliation (see the module header). A
 * grant gated on a switch is in scope too: a switch can flip at any time, so
 * the grant has to come and go with it.
 */
function reconcilable(rule: Rule, owner: ParsedElement): rule is SelectRule | GrantRule {
  if (rule.kind !== "select" && rule.kind !== "grant") return false;
  if (rule.level !== undefined && (rule.kind === "grant" || LEVEL_PLANNED.includes(owner.identity.type))) return false;
  return (rule.requirements ?? "").trim() !== "" || (rule.kind === "grant" && (rule.condition ?? "").trim() !== "");
}

/** Elements whose rules the level planner applies, one level at a time. */
const LEVEL_PLANNED = ["Level", "Class", "Multiclass"];

/**
 * True when opening a file adds what the rule should have put there: the
 * choices a feature opens at a level under a condition, which older versions
 * left out, and the grants that always apply, which are missing when the
 * content had no such grant as the file was written.
 */
function owedOnImport(rule: Rule, owner: ParsedElement): rule is SelectRule | GrantRule {
  if (LEVEL_PLANNED.includes(owner.identity.type)) return false;
  if (rule.kind === "select") return rule.level !== undefined && (rule.requirements ?? "").trim() !== "";
  return rule.kind === "grant" && (rule.requirements ?? "").trim() === "" && (rule.condition ?? "").trim() === "";
}

/** Whether a rule currently applies: its level is reached, its switch is on (grants) and its requirements hold. */
function ruleEligible(
  rule: SelectRule | GrantRule,
  owner: ParsedElement,
  state: CharacterState,
  ctx: ReturnType<typeof createRegistrationContext>,
): boolean {
  if (rule.kind === "select") return selectEligible(rule, state, ctx);
  return grantEligible(rule, state, ctx, owner.identity.id);
}

/** `[level:5]`, `[level:barbarian:3]`, `level:5` — a level test, not an element test. */
const LEVEL_ATOM = /\blevel\s*:/u;

/**
 * True when a rule may be switched *off* again. Losing a level is the delevel
 * planner's business, and it carries a snapshot so the levels can be restored.
 * It is also what keeps an optional class feature applied after a delevel takes
 * its class level away: the feature stays until the player disables the item,
 * rather than silently evaporating while the item still reads as enabled.
 *
 * So a rule whose requirements test a level is removed only when the rest of
 * them fail on their own: the expression is read again with every level test
 * treated as met, and only a rule that still fails has lost something other
 * than a level. A rule with no level test is read as it stands.
 */
function removable(rule: SelectRule | GrantRule, ctx: RequirementContext, switchOpen: boolean): boolean {
  // A closed switch is no level matter: the grant leaves with it.
  if (!switchOpen) return true;
  const requirements = rule.requirements ?? "";
  if (!LEVEL_ATOM.test(requirements)) return true;
  return !evaluateRequirements(requirements, {
    ...ctx,
    level: Number.POSITIVE_INFINITY,
    classLevel: () => Number.POSITIVE_INFINITY,
  });
}

/** The library element a tree node stands for (wrappers carry it as `registered`). */
function ownerElement(library: ElementLibrary, node: RegisteredElement): ParsedElement | undefined {
  const id = node.id || node.registered || "";
  if (id === "") return undefined;
  return library.byId.get(id) ?? ENGINE_INTERNAL_ELEMENTS.get(id);
}

/** The wrapper a select rule spawns for slot `number` (mirrors registerElement). */
function wrapperFor(ownerId: string, select: SelectRule, count: number, number: number): WrapperNode {
  return {
    kind: "wrapper",
    type: select.type,
    name: select.name ?? select.type,
    requiredLevel: select.level ?? 1,
    number: count > 1 ? number : undefined,
    checksum: selectionRuleChecksum(ownerId, select, number),
    isList: select.type === "List",
  };
}

/**
 * The child holding the wrapper this select slot would spawn, if any. The
 * checksum is the reliable key — `number` is not read back off the document —
 * but characters written by other tools carry foreign or empty checksums, so
 * fall back to the wrapper's identifying attributes. `taken` keeps a rule with
 * several slots from binding twice to the same sibling.
 */
function findWrapper(
  node: RegisteredElement,
  owner: ParsedElement,
  wrapper: WrapperNode,
  taken: ReadonlySet<RegisteredElement>,
): RegisteredElement | undefined {
  let fallback: RegisteredElement | undefined;
  for (const child of node.children) {
    if (child.id !== "" || child.requiredLevel === undefined || taken.has(child)) continue;
    const checksum = child.checksum;
    if (checksum === wrapper.checksum) return child;
    if (child.type !== wrapper.type || child.name !== wrapper.name || child.requiredLevel !== wrapper.requiredLevel) continue;
    if (checksum && owner.rules.some((rule) => rule.kind === "select" && hasSelectionChecksum(owner.identity.id, rule, checksum))) continue;
    fallback ??= child;
  }
  return fallback;
}

/** Whether a select that applies is the one behind what a look-alike's wrapper holds. */
function holdsPick(
  rule: SelectRule,
  child: RegisteredElement,
  leaving: readonly SelectRule[],
  library: ElementLibrary,
): boolean {
  const picked = library.byId.get(child.registered ?? "");
  if (picked === undefined) return true;
  // A companion that came with its rule leaves with it: the Drakewarden's
  // Small drake makes room for the Medium one, which is a rule of its own.
  const cameWith = (other: SelectRule): boolean => other.type === "Companion" && other.default === picked.identity.id;
  if (!cameWith(rule) && leaving.some(cameWith)) return false;
  const filter = rule.supports ?? "";
  return filter.includes("$(") || matchesSupports(filter, picked);
}

/**
 * The wrappers that belong to the owner's selects that stay. Content states
 * one choice several times where its terms differ, once for each edition's
 * class or for each size a companion grows to, and a wrapper does not record
 * which of the look-alikes put it there. So the ones that still apply claim
 * theirs first, and the ones that do not may only take away what is left.
 */
function claimedWrappers(
  node: RegisteredElement,
  owner: ParsedElement,
  leaving: ReadonlySet<Rule>,
  library: ElementLibrary,
): Set<RegisteredElement> {
  const claimed = new Set<RegisteredElement>();
  const leavingSelects = [...leaving].filter((rule): rule is SelectRule => rule.kind === "select");
  if (leavingSelects.length === 0) return claimed;
  for (const rule of owner.rules) {
    if (rule.kind !== "select" || leaving.has(rule)) continue;
    const count = rule.number ?? 1;
    for (let number = 1; number <= count; number++) {
      const child = findWrapper(node, owner, wrapperFor(owner.identity.id, rule, count, number), claimed);
      if (child !== undefined && holdsPick(rule, child, leavingSelects, library)) claimed.add(child);
    }
  }
  return claimed;
}

/**
 * What makes two wrappers the same choice to a player, regardless of which
 * element declared them. Content sometimes offers one choice from two places:
 * the shipped wizard's Spellcasting feature declares a "Find Familiar"
 * Companion pick gated on knowing the spell, and the spell declares the same
 * pick itself. Only one of them should become a picker.
 */
function wrapperIdentity(wrapper: { type: string; name: string; requiredLevel?: number }): string {
  return `${wrapper.type}|${wrapper.name}|${wrapper.requiredLevel ?? 1}`;
}

/**
 * Which element already supplies each distinct choice. Built over the whole
 * tree rather than from the rules the sweep examines, because the rule that
 * spawned an existing wrapper often carries no requirements at all and so is
 * never examined — the shipped Find Familiar select is exactly that. First
 * claim wins, so a picker the player may already have used is never displaced
 * by a duplicate the sweep would otherwise add.
 */
function claimedChoices(nodes: readonly RegisteredElement[], into = new Map<string, string>()): Map<string, string> {
  for (const node of nodes) {
    const ownerId = node.id || node.registered || "";
    for (const child of node.children) {
      if (child.requiredLevel === undefined || child.id !== "") continue;
      const key = wrapperIdentity(child);
      if (!into.has(key)) into.set(key, ownerId);
    }
    claimedChoices(node.children, into);
  }
  return into;
}

function findGrantChild(node: RegisteredElement, targetId: string): RegisteredElement | undefined {
  return node.children.find((child) => child.id === targetId);
}

/**
 * Ids an owner's grant rules still grant under `ctx`. Content often grants one
 * target from several rules, one per gating choice — the 2024 Draconic
 * Resistance grants fire separately for Brass, Gold and Red — so an unmet rule
 * may only take its target away when no sibling rule still holds. Level-gated
 * rules are left out: they materialise under a level node, never under the
 * owner (see the module header).
 */
function heldGrantTargets(
  owner: ParsedElement,
  library: ElementLibrary,
  state: CharacterState,
  ctx: ReturnType<typeof createRegistrationContext>,
): Set<string> {
  const held = new Set<string>();
  for (const rule of owner.rules) {
    if (rule.kind !== "grant" || rule.level !== undefined) continue;
    if (!grantSwitchOpen(state, owner.identity.id, rule.condition)) continue;
    if ((rule.requirements ?? "").trim() !== "" && !evaluateRequirements(rule.requirements, ctx)) continue;
    const target = resolveGrant(rule, library);
    if (target !== undefined) held.add(target.identity.id);
  }
  return held;
}

interface Removal {
  path: number[];
  ids: Set<string>;
  flip: RuleFlip;
}

interface Addition {
  parentPath: number[];
  insertIndex: number;
  nodes: TreeNode[];
  sumIds: string[];
  flips: RuleFlip[];
}

const startsWith = (path: number[], prefix: number[]): boolean =>
  prefix.length <= path.length && prefix.every((index, position) => path[position] === index);

/** Class/Multiclass container paths and the class level reached in each. */
function classContainers(state: CharacterState): Array<{ path: number[]; level: number }> {
  const levels = new Map<string, number>();
  for (const entry of state.levelHistory) {
    levels.set(entry.classId, Math.max(levels.get(entry.classId) ?? 0, entry.classLevel));
  }
  const out: Array<{ path: number[]; level: number }> = [];
  const walk = (nodes: RegisteredElement[], path: number[]): void => {
    nodes.forEach((node, index) => {
      const here = [...path, index];
      const registered = node.registered ?? "";
      if ((node.type === "Class" || node.type === "Multiclass") && registered !== "") {
        out.push({ path: here, level: levels.get(registered) ?? state.level });
      }
      walk(node.children, here);
    });
  };
  walk(state.elements, []);
  return out;
}

/**
 * Plans the edits that bring requirement-gated select and grant rules back in
 * line with the character's registered elements. Returns `changed: false` and
 * no edits when every rule already agrees — the common case, and what keeps
 * this off the byte-fidelity path for mutations that flip nothing.
 */
export function reconcileRegistrationRules(
  document: Dnd5eDocument,
  state: CharacterState,
  library: ElementLibrary,
  importing = false,
): RuleReconcileResult {
  if (document.root.build.elements?.node === undefined) return NOTHING;

  // `level=` inside a class container means that class's level, everywhere else
  // the character's — the same split the leveling planner makes. Requirement
  // atoms like [level:3] read ctx.level, so the context follows the walk.
  const containers = classContainers(state);
  const contexts = new Map<number, ReturnType<typeof createRegistrationContext>>();
  const contextFor = (level: number): ReturnType<typeof createRegistrationContext> => {
    let ctx = contexts.get(level);
    if (ctx === undefined) {
      ctx = createRegistrationContext(state, library, additions.flatMap(({ sumIds }) => sumIds), level);
      contexts.set(level, ctx);
    }
    return ctx;
  };
  const levelAt = (path: number[]): number => {
    let level = state.level;
    let depth = 0;
    for (const container of containers) {
      if (container.path.length > depth && startsWith(path, container.path)) {
        level = container.level;
        depth = container.path.length;
      }
    }
    return level;
  };

  const removals: Removal[] = [];
  const additions: Addition[] = [];

  // Pass A — everything the current registrations switch off, decided against
  // the pre-sweep registered set so no removal depends on walk order.
  const removedWrappers = new Set<RegisteredElement>();
  const claimed = claimedChoices(state.elements);
  const walkRemovals = (nodes: RegisteredElement[], path: number[]): void => {
    nodes.forEach((node, index) => {
      const here = [...path, index];
      const owner = ownerElement(library, node);
      if (owner !== undefined) {
        const ctx = contextFor(levelAt(here));
        const leaving = new Set(
          owner.rules.filter((rule) => reconcilable(rule, owner)).filter((rule) => {
            if (ruleEligible(rule, owner, state, ctx)) return false;
            if (rule.level !== undefined) return true;
            return removable(rule, ctx, rule.kind !== "grant" || grantSwitchOpen(state, owner.identity.id, rule.condition));
          }),
        );
        const taken = claimedWrappers(node, owner, leaving, library);
        let held: Set<string> | undefined;
        for (const rule of leaving) {
          if (rule.kind === "select") {
            const count = rule.number ?? 1;
            for (let number = 1; number <= count; number++) {
              const wrapper = wrapperFor(owner.identity.id, rule, count, number);
              const child = findWrapper(node, owner, wrapper, taken);
              if (child === undefined) continue;
              taken.add(child);
              removedWrappers.add(child);
              removals.push({
                path: [...here, node.children.indexOf(child)],
                ids: subtreeIds([child]),
                flip: { kind: "select-removed", ownerId: owner.identity.id, key: wrapper.checksum ?? "" },
              });
            }
            continue;
          }
          const target = resolveGrant(rule, library);
          if (target === undefined) continue;
          held ??= heldGrantTargets(owner, library, state, ctx);
          if (held.has(target.identity.id)) continue;
          const child = findGrantChild(node, target.identity.id);
          if (child === undefined) continue;
          removals.push({
            path: [...here, node.children.indexOf(child)],
            ids: subtreeIds([child]),
            flip: { kind: "grant-removed", ownerId: owner.identity.id, key: target.identity.id },
          });
        }
      }
      walkRemovals(node.children, here);
    });
  };
  // Older files can lack the follow-up choices. Leave all existing picks
  // alone on load, even when the current library differs from the writer's.
  if (!importing) walkRemovals(state.elements, []);

  // Rules naming the same child collapse to one removal, since two deletes of
  // one span would also eat the XML after it. Then only the outermost removal
  // in a branch gets an edit; the rest ride along inside its subtree.
  const unique = [...new Map(removals.map((removal) => [removal.path.join("/"), removal] as const)).values()];
  const outermost = unique.filter(
    (candidate) =>
      !unique.some(
        (other) =>
          other !== candidate && other.path.length < candidate.path.length && startsWith(candidate.path, other.path),
      ),
  );
  const staleIds = new Set<string>();
  for (const removal of outermost) for (const id of removal.ids) staleIds.add(id);

  // Pass B — what the post-removal state switches on. Dropping the stale ids
  // from each context lets a disable/enable pair settle in a single sweep: a
  // race's fixed language grants come back as its customized-language picks go.
  for (const ctx of contexts.values()) {
    for (const id of staleIds) ctx.registered.delete(id);
  }
  const due = importing ? owedOnImport : reconcilable;
  const walkAdditions = (nodes: RegisteredElement[], path: number[]): void => {
    nodes.forEach((node, index) => {
      const here = [...path, index];
      if (outermost.some((removal) => startsWith(here, removal.path))) return;
      const owner = ownerElement(library, node);
      if (owner !== undefined) {
        const ctx = contextFor(levelAt(here));
        const spawned: TreeNode[] = [];
        const sumIds: string[] = [];
        const flips: RuleFlip[] = [];
        const taken = new Set(removedWrappers);
        for (const rule of owner.rules) {
          if (!due(rule, owner)) continue;
          if (!ruleEligible(rule, owner, state, ctx)) continue;
          if (rule.kind === "select") {
            const count = rule.number ?? 1;
            for (let number = 1; number <= count; number++) {
              const wrapper = wrapperFor(owner.identity.id, rule, count, number);
              const standing = findWrapper(node, owner, wrapper, taken);
              if (standing !== undefined) {
                taken.add(standing);
                continue;
              }
              const claimant = claimed.get(wrapperIdentity(wrapper));
              if (claimant !== undefined && claimant !== owner.identity.id) continue;
              if (number === 1 && !importing) {
                const before = ctx.ids.length;
                registerDefaultCompanion(wrapper, rule, library, state, ctx, new Set());
                sumIds.push(...ctx.ids.slice(before));
              }
              spawned.push(wrapper);
              flips.push({ kind: "select-added", ownerId: owner.identity.id, key: wrapper.checksum ?? "" });
            }
            continue;
          }
          if (rule.kind !== "grant") continue;
          const target = resolveGrant(rule, library);
          if (target === undefined) continue;
          if (ctx.registered.has(target.identity.id) || ctx.ids.includes(target.identity.id)) continue;
          if (findGrantChild(node, target.identity.id) !== undefined) continue;
          const before = ctx.ids.length;
          const registered = registerElement(target, library, state, ctx, new Set());
          if (registered === null) continue;
          const added = ctx.ids.slice(before);
          for (const other of contexts.values()) for (const id of added) other.registered.add(id);
          spawned.push({ kind: "element", element: target, children: registered });
          sumIds.push(...added);
          flips.push({ kind: "grant-added", ownerId: owner.identity.id, key: target.identity.id });
        }
        if (spawned.length > 0) {
          // Appended rather than slotted into rule order: appending keeps every
          // existing sibling's index, and so its selection-rule path, stable.
          additions.push({ parentPath: here, insertIndex: node.children.length, nodes: spawned, sumIds, flips });
        }
      }
      walkAdditions(node.children, here);
    });
  };
  walkAdditions(state.elements, []);

  if (outermost.length === 0 && additions.length === 0) return NOTHING;

  const edits: RawEdit[] = [];
  for (const removal of outermost) {
    const node = nodeByPath(document, removal.path);
    if (node !== null) edits.push(removeNodeEdit(document.raw, node));
  }
  if (additions.length > 0) {
    edits.push(
      ...nestedInsertEdits(
        document,
        additions.map(({ parentPath, insertIndex, nodes }) => ({ parentPath, insertIndex, nodes })),
      ),
    );
  }

  const sum = [
    ...state.sum.elements.filter((entry) => !staleIds.has(entry.id)),
    ...additions.flatMap((addition) => addition.sumIds).map((id) => ({ type: resolveElementType(library, id), id })),
  ];
  if (!importing || sum.length > state.sum.elements.length) edits.push(...planSumReplaceEdits(document, sum));
  // A file's own tally stands until the character changes.
  if (importing) return { edits, changed: true, flips: additions.flatMap((addition) => addition.flips) };

  // The tally is the file format's own count of registrations, taken over the
  // tree the sweep leaves behind: an empty wrapper does not count, so only a
  // removed *filled* wrapper (or a removed item or granted feature) moves it and
  // additions never do. Counting with the shared function keeps a granted
  // feature in the tally, which a sum of the pieces would leave out.
  const surviving = pruneTree(state.elements, staleIds);
  edits.push(
    ...planElementsCountEdits(
      document,
      state.levelCount,
      registrationCount({ ...state, elements: surviving, sum: { ...state.sum, elements: sum } }),
    ),
  );

  assertDisjoint(edits);
  return {
    edits,
    changed: true,
    flips: [...outermost.map((removal) => removal.flip), ...additions.flatMap((addition) => addition.flips)],
  };
}

/**
 * Refuses a plan whose edits overlap. `applyRawEdits` splices back to front, so
 * overlapping spans cut into neighbouring markup and leave a document that no
 * longer parses; an engine error here says what went wrong instead.
 */
function assertDisjoint(edits: readonly RawEdit[]): void {
  let widest: RawEdit | undefined;
  for (const edit of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (widest !== undefined && edit.start < widest.end) {
      throw engineError("internal", `requirement reconcile planned overlapping edits at offset ${edit.start}`, {
        spans: [
          [widest.start, widest.end],
          [edit.start, edit.end],
        ],
      });
    }
    if (widest === undefined || edit.end > widest.end) widest = edit;
  }
}

function pruneTree(nodes: RegisteredElement[], stale: ReadonlySet<string>): RegisteredElement[] {
  return nodes
    .filter((node) => {
      const id = node.id || node.registered || "";
      return id === "" || !stale.has(id);
    })
    .map((node) => ({ ...node, children: pruneTree(node.children, stale) }));
}
