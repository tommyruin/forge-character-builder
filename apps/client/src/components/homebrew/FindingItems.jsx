// The engine's findings about a pack as list items: what kind of thing is wrong, then the finding.

import { findingText, findingTitle } from './packHealth';

export default function FindingItems({ findings }) {
  return (findings ?? []).map((finding, index) => (
    <li key={index}>
      <strong>{findingTitle(finding)}.</strong> {findingText(finding)}
    </li>
  ));
}
