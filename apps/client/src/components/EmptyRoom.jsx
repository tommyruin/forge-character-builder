import InkMap from '../InkMap.jsx';

/**
 * An empty place in the builder: one inked room marked with what belongs
 * there (a GLYPHS name), saying how to fill it.
 */
export default function EmptyRoom({ glyph, title, actions = null, children, ...rest }) {
  return (
    <InkMap className="fcb-empty-room">
      <section {...rest} data-ink-room={glyph}>
        <div data-ink-clear="">
          <h2>{title}</h2>
          {children}
        </div>
        {actions && (
          <div className="fcb-toolbar" data-ink-clear="">
            {actions}
          </div>
        )}
      </section>
    </InkMap>
  );
}
