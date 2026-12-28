import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { shell } from '@shell';
import { api } from '../../api';
import useSheetTemplateSetting from '../../hooks/useSheetTemplateSetting';
import useSheetColoursSetting from '../../hooks/useSheetColoursSetting';
import useSheetFontsSetting from '../../hooks/useSheetFontsSetting';
import useSheetPagesSetting from '../../hooks/useSheetPagesSetting';
import useSheetAbilitySetting from '../../hooks/useSheetAbilitySetting';
import useSheetLayoutOptionsSetting from '../../hooks/useSheetLayoutOptionsSetting';
import { effectiveSheetLayout, sheetLayoutCacheKey, resourceTrackersCacheKey, resourceTrackerSheetOptions } from '../../sheetLayoutOptionsSetting.js';
import { loadSheetBrandImage } from '../../sheetBrandImage.js';
import { useWorkspace } from '../WorkspaceContext';
import PdfCanvasViewer from '../PdfCanvasViewer';
import WorkspaceTabLayout from '../WorkspaceTabLayout';
import Icon from '../Icon';
import {
  sheetCacheKey,
  getCachedSheet,
  putCachedSheet,
  sharedSheetGeneration,
} from '../sheetCache';

// CHARACTER SHEET tab. The full sheet (all card pages): api.characters.sheetBytes returns
// raw PDF bytes generated in-browser by the engine, rendered to a scroll-preserving pdf.js
// canvas. Shares the cross-mount sheet cache with the Split View preview so tab round-trips
// reuse work, and the Download link builds a blob URL from the same bytes.
export default function SheetTab() {
  const {
    id,
    mutationTick,
    libraryRevision = 0,
    active,
    registerPrimaryScroll,
  } = useWorkspace();
  const [nonce, setNonce] = useState(0);
  const [zoom, setZoom] = useState(1); // sheet PDF zoom (1 = fit width); useful on phones
  const viewer = useRef(null);
  const [position, setPosition] = useState({ page: 1, count: 0 });
  const [failedPreview, setFailedPreview] = useState(false);
  const attachViewer = useCallback((node) => {
    viewer.current = node;
    registerPrimaryScroll(node);
  }, [registerPrimaryScroll]);
  const onPage = useCallback((page, count) => {
    setPosition((last) => last.page === page && last.count === count ? last : { page, count });
    setFailedPreview(false);
  }, []);
  const showPreviewError = useCallback(() => setFailedPreview(true), []);
  const { templateSet } = useSheetTemplateSetting();
  const { colours, coloursKey } = useSheetColoursSetting();
  const { fonts, fontsKey } = useSheetFontsSetting();
  const { pages, pagesKey } = useSheetPagesSetting();
  const { emphasizeAbilityModifiers } = useSheetAbilitySetting();
  const { options: layoutOptions } = useSheetLayoutOptionsSetting();
  const { inventoryNotes, paper, editableFields } = layoutOptions;
  const { resourceTrackers, resourceTrackersList, resourceTrackersInline } = resourceTrackerSheetOptions(layoutOptions);
  const layout = useMemo(() => effectiveSheetLayout(templateSet, layoutOptions), [templateSet, layoutOptions]);
  // Trackers off or listed changes the rendered sheet, so it changes every cache key built from this.
  // What is spent on the Resources tab is a character edit: it bumps the mutation tick.
  const layoutKey = sheetLayoutCacheKey(layout, layoutOptions) + resourceTrackersCacheKey(layoutOptions);
  // Debounced view of mutationTick: a burst of cascading mutations (multi-step
  // selections, level-ups) folds into one full-sheet regeneration instead of
  // rendering once per tick. Seeded from the current tick so the first mount
  // generates immediately.
  const [debouncedTick, setDebouncedTick] = useState(mutationTick);
  useEffect(() => {
    if (!active || debouncedTick === mutationTick) return undefined;
    const handle = window.setTimeout(() => setDebouncedTick(mutationTick), 250);
    return () => window.clearTimeout(handle);
  }, [active, debouncedTick, mutationTick]);
  // Only written from the async resolution; `loading` is derived by comparing keys.
  const [state, setState] = useState({ key: null, bytes: null, error: null });
  const key = `${id}#${libraryRevision}#${debouncedTick}#${templateSet}#${coloursKey}#${fontsKey}#${pagesKey}#${emphasizeAbilityModifiers}#${inventoryNotes}#${layoutKey}#${nonce}`;

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    const runKey = key;
    const cacheKey = sheetCacheKey(
      id,
      debouncedTick,
      false,
      libraryRevision,
      templateSet,
      coloursKey,
      fontsKey,
      pagesKey,
      emphasizeAbilityModifiers,
      inventoryNotes,
      layoutKey,
    );

    // Manual Regenerate (nonce > 0) always re-renders; automatic loads may serve the cache.
    // Deferred to a microtask so the state lands in a callback, not synchronously in the
    // effect body (react-hooks/set-state-in-effect).
    if (nonce === 0) {
      const cached = getCachedSheet(cacheKey);
      if (cached) {
        Promise.resolve().then(() => {
          if (!cancelled) setState({ key: runKey, bytes: cached, error: null });
        });
        return () => {
          cancelled = true;
        };
      }
    }

    // Share one generation across StrictMode's doubled dev mount: both effect runs await the
    // same promise (keyed by runKey, incl. the manual-refresh nonce), and each sets state only
    // if its own cleanup hasn't cancelled it — so the surviving mount always renders.
    sharedSheetGeneration(runKey, () =>
      loadSheetBrandImage().then((brandImage) =>
        api.characters.sheetBytes(id, {
          lite: false, paper, editableFields, templateSet, colours, fonts, emphasizeAbilityModifiers, include: pages,
          inventoryNotes, resourceTrackers, resourceTrackersList, resourceTrackersInline,
          layout, brandImage, footerText: `Generated with ${shell.appName}.`,
        })),
    )
      .then((bytes) => {
        putCachedSheet(cacheKey, bytes);
        if (!cancelled) setState({ key: runKey, bytes, error: null });
      })
      .catch((e) => {
        if (!cancelled)
          setState({ key: runKey, bytes: null, error: e.message });
      });

    return () => {
      cancelled = true;
    };
  }, [active, id, key, libraryRevision, debouncedTick, nonce, paper, editableFields, templateSet, colours, coloursKey, fonts, fontsKey, pages, pagesKey, emphasizeAbilityModifiers, inventoryNotes, resourceTrackers, resourceTrackersList, resourceTrackersInline, layout, layoutKey]);

  const ready = state.key === key && debouncedTick === mutationTick;
  const bytes = ready ? state.bytes : null;
  const error = ready ? state.error : null;

  // Build a blob URL for the download link from the current bytes (revoked on change/unmount).
  const link = useRef(null);
  useEffect(() => {
    if (!bytes) return undefined;
    const anchor = link.current;
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    anchor.href = url;
    globalThis.__FCB_SHEET_BYTES__ = bytes;
    return () => {
      anchor.removeAttribute('href');
      URL.revokeObjectURL(url);
      if (globalThis.__FCB_SHEET_BYTES__ === bytes) delete globalThis.__FCB_SHEET_BYTES__;
    };
  }, [bytes]);

  return (
    <WorkspaceTabLayout
      as="section"
      panel
      className="fcb-sheet-tab"
      data-sheet-bytes={bytes?.byteLength ?? 0}
    >
      <div className="fcb-sheet-tools" role="group" aria-label="Sheet controls">
        <select
          className="fcb-page-picker"
          aria-label="Go to page"
          title="Go to page"
          value={position.page}
          disabled={!bytes || failedPreview || position.count < 2}
          onChange={(event) => {
            const node = viewer.current;
            const target = node?.children[Number(event.target.value) - 1];
            if (target) node.scrollTop = target.offsetTop;
          }}
        >
          {position.count ? Array.from({ length: position.count }, (_, index) => (
            <option key={index} value={index + 1}>{index + 1} / {position.count}</option>
          )) : <option value={1}>…</option>}
        </select>
        <div className="fcb-sheet-zoom" role="group" aria-label="Zoom sheet">
          <button
            className="fcb-icon-button fcb-sheet-zoom-button"
            onClick={() =>
              setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))
            }
            disabled={!bytes || zoom <= 0.5}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <Icon name="remove" />
          </button>
          <button
            className="fcb-button fcb-sheet-zoom-value"
            onClick={() => setZoom(1)}
            disabled={!bytes}
            title="Reset zoom to fit width"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            className="fcb-icon-button fcb-sheet-zoom-button"
            onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))}
            disabled={!bytes || zoom >= 3}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <Icon name="add" />
          </button>
        </div>
        <button
          onClick={() => setNonce((n) => n + 1)}
          className="fcb-icon-button"
          disabled={!ready}
          aria-label={
            ready ? 'Regenerate character sheet' : 'Generating character sheet'
          }
          title={
            ready ? 'Regenerate character sheet' : 'Generating character sheet'
          }
        >
          <Icon name="refresh" />
        </button>
        <a
          ref={link}
          download={`${id}.pdf`}
          aria-disabled={!bytes}
          aria-label="Save character sheet"
          title="Save character sheet"
          className={`fcb-button fcb-button-primary ${bytes ? '' : 'pointer-events-none opacity-50'}`}
        >
          <Icon name="save" />
          <span>Save</span>
        </a>
      </div>
      <div className="fcb-panel-body fcb-sheet-body">
        {!ready && !state.bytes && (
          <p className="fcb-empty-copy">Generating character sheet…</p>
        )}
        {ready && error && <p className="fcb-alert">{error}</p>}
        {failedPreview && <p role="alert" className="fcb-alert">Preview unavailable. Regenerate the sheet or save the PDF.</p>}
        {state.bytes && (
          <PdfCanvasViewer
            bytes={state.bytes}
            zoom={zoom}
            scrollRef={attachViewer}
            onPage={onPage}
            onError={showPreviewError}
            className="w-full rounded border border-[var(--fcb-border)] bg-[var(--fcb-surface)]"
          />
        )}
      </div>
    </WorkspaceTabLayout>
  );
}
