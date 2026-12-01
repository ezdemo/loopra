import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Switch } from '@nextui-org/react';
import { ArrowLeft, Check, ChevronRight, X } from 'lucide-react';
import { agentOptionLabel, configValue, type AgentConfigOption, type AgentConfigState } from '../agent-config';

/**
 * Optional Agent-specific settings that have no shared composer counterpart
 * (Claude's persona picker, future engine flags). Standard `mode`, `model` and
 * `thought_level` options are rendered by the composer's own controls instead.
 */
export default function AgentConfigControls({ id, state, options, onClose }: { id: string; state: AgentConfigState; options: AgentConfigOption[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [optionId, setOptionId] = useState<string | null>(null);
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const returnFocusId = useRef<string | null>(null);
  const activeOption = options.find(option => option.id === optionId && option.type === 'select');
  const activeId = activeOption?.id;
  const current = activeOption ? configValue(activeOption) : '';
  const choices = activeOption?.options || [];
  const visibleChoices = activeOption && current && !choices.some(choice => choice.value === current)
    ? [{ value: current, name: current, group: null, description: undefined }, ...choices] : choices;

  useLayoutEffect(() => {
    if (activeId) {
      const choice = panel.current?.querySelector<HTMLButtonElement>('.agent-config-choice[aria-current="true"]:not(:disabled)')
        || panel.current?.querySelector<HTMLButtonElement>('.agent-config-choice:not(:disabled)');
      if (choice) { choice.focus(); return; }
    } else if (returnFocusId.current !== null) {
      const row = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('.agent-config-row') || [])
        .find(button => button.dataset.optionId === returnFocusId.current);
      returnFocusId.current = null;
      if (row) { row.focus(); return; }
    }
    heading.current?.focus({ preventScroll: true });
  }, [activeId]);

  useEffect(() => {
    if (optionId !== null && activeId === undefined) setOptionId(null);
  }, [activeId, optionId]);

  function back() { setOptionId(null); }

  return <section id={id} ref={panel} role="dialog" aria-labelledby={`${id}-title`} onKeyDown={event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (activeOption) back(); else onClose();
  }}>
    <div className="composer-popover-header agent-config-header">
      <div>
        {activeOption && <Button isIconOnly size="sm" variant="light" aria-label={t('common.back')} onPress={back}><ArrowLeft size="1rem" /></Button>}
        <h2 className="agent-config-title" id={`${id}-title`} ref={heading} tabIndex={-1}>{activeOption?.name || t('composer.moreAgentConfig')}</h2>
      </div>
      <Button isIconOnly size="sm" variant="light" aria-label={t('composer.closeInputPopup')} onPress={onClose}><X size="1rem" /></Button>
    </div>
    <div key={activeId === undefined ? 'overview' : `option:${activeId}`} className="agent-config-body" aria-busy={state.busy}>
      {activeOption ? <>
        {activeOption.description && <p className="agent-config-description">{activeOption.description}</p>}
        {visibleChoices.map(choice => <Button type="button" key={choice.value} variant="light" className="agent-config-choice"
          aria-current={choice.value === current ? 'true' : undefined} isDisabled={state.busy} onPress={() => {
            if (state.busy) return;
            if (choice.value !== current) void state.onChange(activeOption.id, choice.value);
            back();
          }}>
          <span>{choice.group ? `${choice.group} / ${choice.name}` : choice.name}{choice.description && <small>{choice.description}</small>}</span>
          {choice.value === current && <Check size="0.9375rem" aria-hidden="true" />}
        </Button>)}
      </> : options.map(option => option.type === 'boolean'
        ? <Switch key={option.id} size="sm" title={option.description} classNames={{ base: 'agent-config-switch', wrapper: 'agent-config-switch-track', label: 'agent-config-switch-label' }}
            isSelected={option.currentValue === true} isDisabled={state.busy} onValueChange={value => void state.onChange(option.id, value)}>{option.name}</Switch>
        : <Button key={option.id} variant="light" className="agent-config-row" data-option-id={option.id} isDisabled={!option.options?.length && !configValue(option)} onPress={() => {
            returnFocusId.current = option.id;
            setOptionId(option.id);
          }}>
            <span className="agent-config-row-label">{option.name}</span>
            <span className="agent-config-row-value">{agentOptionLabel(option) || '\u2014'}</span>
            <ChevronRight size="0.875rem" aria-hidden="true" />
          </Button>)}
    </div>
  </section>;
}
