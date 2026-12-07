// "Now": the current clean while the vacuum cleans, otherwise the last one.
import type { PanelProps } from '../../card/panels';
import { capitalize, DASH } from '../../format/values';
import { MapPicture } from '../../ui/map-picture';
import { ErrorNotice, Notice } from '../../ui/notice';
import { scrollRegion } from '../../ui/region';
import { CurrentClean } from './current-clean';
import { LastClean } from './last-clean';

export function NowPanel(props: PanelProps) {
  const { data, t } = props;
  const { live, stateText } = data;
  if (live.status === 'loading') {
    return <Notice>{t('notice.loading')}</Notice>;
  }
  if (live.status === 'error') {
    return <ErrorNotice code={live.code} t={t} />;
  }
  return live.data.active ? (
    <CurrentClean {...props} live={live.data} />
  ) : (
    <>
      <h2>{capitalize(stateText ?? DASH)}</h2>
      {/* As while cleaning, with the last clean where the steps are. */}
      <div class="now-columns">
        <MapPicture
          picture={data.mapPicture(live.data.map_entity)}
          failed={data.failedPictures}
          shape={data.mapShape}
          entity={live.data.map_entity ?? ''}
          zoom={data.mapZoom}
          fixed={!!props.fixed}
          t={t}
        />
        <div class="beside" {...scrollRegion(props.fixed, t('now.last_clean'))}>
          <LastClean {...props} />
        </div>
      </div>
    </>
  );
}
