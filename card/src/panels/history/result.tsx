// How a clean ended: its icon and the word, shown with the facts of the clean.
import type { Translate } from '../../i18n';
import { Icon } from '../../ui/icon';

export function Result({ result, t }: { result: 'completed' | 'interrupted'; t: Translate }) {
  return (
    <span class={result === 'interrupted' ? 'result-mark interrupted' : 'result-mark'}>
      <Icon name={result === 'interrupted' ? 'warning' : 'completed'} />
      {t(`clean.${result}`)}
    </span>
  );
}
