import type { ReactNode } from 'react';
import { Enter } from '../components/Motion';
import { LoopraMark } from '../components/ui';

// Reuse the same contours across drafts. Only the SVG's opacity and scale
// change during entry, so typing never recalculates paths or starts a timer.
const contours = Array.from({ length: 17 }, (_, index) => {
  const t = index / 16;
  return <path key={index} d={`M0 ${74 - 49 * t}
    C95 ${-65 + 129 * t} 131 ${141 - 62 * t} 219 ${69 - 42 * t}
    S340 ${25 + 41 * t} 440 54
    C547 ${112 - 92 * t} 588 ${83 - 54 * t} 651 ${44 + 36 * t}
    S794 ${4 + 90 * t} 880 ${81 - 59 * t}`} />;
});

export default function WelcomeShell({ switchers, children }: { switchers?: ReactNode; children?: ReactNode }) {
  return <section className="welcome-shell">
    <Enter as="div" className="welcome-intro">
      <svg className="welcome-contours" aria-hidden="true" viewBox="0 0 880 112" preserveAspectRatio="none" fill="none" stroke="currentColor">
        {contours}
      </svg>
      <h1 className="welcome-logo" aria-label="Loopra"><LoopraMark /><span className="welcome-wordmark">Loopra</span></h1>
    </Enter>
    {switchers ? <div className="welcome-switchers">{switchers}</div> : null}
    {children}
  </section>;
}
