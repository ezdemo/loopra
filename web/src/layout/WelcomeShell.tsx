import type { ReactNode } from 'react';
import { Enter } from '../components/Motion';
import { LoopraMark } from '../components/ui';
import WelcomeGlyphs from './WelcomeGlyphs';

export default function WelcomeShell({ panel, switchers, children }: { panel?: ReactNode; switchers?: ReactNode; children: ReactNode }) {
  return <div className="welcome-home">
    <div className="welcome-body">
      <section className="welcome-shell">
        <Enter as="div" className="welcome-intro">
          <WelcomeGlyphs />
          <h1 className="welcome-logo" aria-label="Loopra"><LoopraMark /><span className="welcome-wordmark">Loopra</span></h1>
        </Enter>
        {panel}
      </section>
    </div>
    <div className="chat-composer-area">
      {switchers && <div className="welcome-switchers">{switchers}</div>}
      {children}
    </div>
  </div>;
}
