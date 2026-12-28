// Delapouite and Lorc, CC BY 3.0. See assets/heraldry/LICENSE.md.
const files = import.meta.glob('../assets/heraldry/*.svg', {
  eager: true, query: '?url&no-inline', import: 'default',
});

/** @param {{ motif: string }} props */
export default function ChoiceEmblem({ motif }) {
  const url = files['../assets/heraldry/' + motif + '.svg'];
  if (!url) return null;
  return (
    <span
      className="fcb-choice-emblem"
      aria-hidden="true"
      style={{ maskImage: 'url("' + url + '")' }}
    />
  );
}
