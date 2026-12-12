import type { ReactNode } from 'react';
import { Enter } from '../components/Motion';
import { LoopraMark } from '../components/ui';
import WelcomeGlyphs from './WelcomeGlyphs';

export default function WelcomeShell({ switchers, children }: { switchers?: ReactNode; children?: ReactNode }) {
  return <section className="welcome-shell">
    <Enter as="div" className="welcome-intro">
      <WelcomeGlyphs />
      <h1 className="welcome-logo" aria-label="Loopra"><LoopraMark /><span className="welcome-wordmark">Loopra</span></h1>
    </Enter>
    {switchers ? <div className="welcome-switchers">{switchers}</div> : null}
    {children}
  </section>;
}
