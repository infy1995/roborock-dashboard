import liveCameraSettings from '../../../tests/fixtures/websocket/live_camera_settings.json';
import liveCarpetSettings from '../../../tests/fixtures/websocket/live_carpet_settings.json';
import liveFloorSettings from '../../../tests/fixtures/websocket/live_floor_settings.json';
import liveRobotSettings from '../../../tests/fixtures/websocket/live_robot_settings.json';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { createTranslator } from '../i18n';
import { fakeHass, mount, pendingWS, settle, VACUUM } from '../testing/fake-hass';
import {
  DEVICE_SETTINGS,
  deviceBlockText,
  deviceName,
  deviceNote,
  deviceNotice,
  deviceOptions,
  deviceRowStands,
  deviceRowText,
  deviceValue,
  isSwitch,
  nearestStep,
  saysItself,
  takesTime,
  timedForm,
  useDeviceSettings,
  type DeviceReads,
} from './device-settings';
import type { ControlAnswer, ControlRejected } from './controls';
import type { DeviceSettingRow, DeviceSettingsGroup } from './types';

const t = createTranslator('en');
const row = (key: string, value: string | null, options: string[] = [], more: Partial<DeviceSettingRow> = {}) =>
  ({ key, status: value === null ? 'unread' : 'ready', value, options, time: null, ...more }) as DeviceSettingRow;

describe('the words of a setting', () => {
  it.each([
    ['smart_wash', 'room', 'After each room'],
    ['smart_wash', '600', 'Every 10 min'],
    // Not offered, but a robot may hold it.
    ['smart_wash', '2400', 'Every 40 min'],
    ['smart_wash', '0', '0'],
    ['wash_towel_mode', '10', 'Automatic'],
    ['wash_towel_mode', '0', 'Low'],
    ['wash_water_temperature', '2', 'Hot'],
    ['cleaning_fluid', '3', 'More'],
    // A code without a word is its number.
    ['cleaning_fluid', '2', '2'],
    ['dust_collection_switch', '2', 'During a clean too'],
    ['dust_collection_mode', '4', 'Maximum'],
    ['dry_status', '0', 'Only by hand'],
    ['dry_time', '10800', '3 h'],
    ['dry_time', '5400', '1 h 30 min'],
    ['carpet_mode', 'cross', 'Only cross'],
    ['gap_clean', '1', 'On'],
    ['carpet_first', '0', 'Off'],
    ['remove_mop', '3', '3'],
    // No switch: its codes are no on and off.
    ['cleaning_fluid', '4', '4'],
    ['clean_direction', '1', 'Along the floorboards'],
    ['clean_direction', '3', '3'],
    ['volume', '50', '50%'],
    // Between two steps: what the vacuum has.
    ['volume', '33', '33%'],
    ['off_peak', '0', 'Off'],
    ['dnd', '1', 'At set hours'],
    ['dnd', '2', '2'],
    // Any other code without a word is never shown.
    ['carpet_mode', 'mode_7', '–'],
  ])('%s at %s reads "%s"', (key, value, text) => {
    expect(deviceRowText(row(key, value), t)).toBe(text);
  });

  it('a set time is named in the row, one the card cannot show is not', () => {
    expect(deviceRowText(row('dry_status', '2', [], { time: '07:05' }), t)).toBe('Daily at 07:05');
    expect(deviceRowText(row('dry_status', '2'), t)).toBe('At a set time');
    // The stored time says nothing while it is not used.
    expect(deviceRowText(row('dry_status', '1', [], { time: '07:05' }), t)).toBe('After washing the mop');
    expect(deviceRowText(row('dry_status', null), t)).toBe('–');
  });

  it('a period is told by its ends, with a dash between them, while it is on', () => {
    for (const key of ['dnd', 'off_peak']) {
      expect(deviceRowText(row(key, '1', ['0', '1'], { time: '22:00-07:00' }), t)).toBe('22:00–07:00');
      expect(deviceRowText(row(key, '0', ['0', '1'], { time: '22:00-07:00' }), t)).toBe('Off');
      expect(deviceRowText(row(key, '0', ['0', '1']), t, { option: '1', time: '23:30-06:00' })).toBe('23:30–06:00');
    }
  });

  it('the slider of the volume starts from the nearest step, the lower of two', () => {
    const from = (value: string | null, ...options: string[]) => nearestStep(row('volume', value, options));
    expect(from('33', '30', '35', '40')).toBe('35');
    expect(from('32', '30', '35', '40')).toBe('30');
    expect(from('35', '30', '40')).toBe('30');
    expect(from('35', '40', '30')).toBe('30');
    expect(from('3', '30', '35')).toBe('30');
    expect(from('100', '5', '90')).toBe('90');
    expect([from(null, '30'), from('33')]).toEqual([undefined, undefined]);
  });

  it('a value that is chosen is worded as the row it will be', () => {
    const now = row('dry_status', '1', ['0', '1', '2'], { time: '13:33' });
    expect(deviceRowText(now, t, { option: '2', time: '06:30' })).toBe('Daily at 06:30');
    expect(deviceRowText(now, t, { option: '0' })).toBe('Only by hand');
  });

  it('the options come with their notes, in the order of the payload', () => {
    expect(deviceOptions(row('wash_towel_mode', '10', ['10', '0', '1', '2']), t)).toEqual([
      { option: '10', label: 'Automatic' },
      { option: '0', label: 'Low', note: 'A quicker wash that uses less water.' },
      { option: '1', label: 'Medium' },
      { option: '2', label: 'High', note: 'A longer wash that uses more water.' },
    ]);
    // The option is the choice, not the time that is set.
    expect(deviceOptions(row('dry_status', '2', ['2'], { time: '07:05' }), t)).toEqual([
      { option: '2', label: 'At a set time', note: 'If the mop was washed, drying starts at this time.' },
    ]);
  });

  it('an option without a word is left out, but for a number', () => {
    expect(deviceOptions(row('carpet_mode', 'vacuum', ['vacuum', 'mode_7', 'avoid', '7']), t).map(({ label }) => label)).toEqual([
      'Vacuum only', 'Avoid', '7',
    ]);
  });

  // The approved words of each row: its name, what it does, then its options with theirs.
  const WORDS: Record<'en' | 'pl', [string, string[]][]> = {
    en: [
      ['carpet_mode', ['On carpets', 'Vacuum only', 'The mop is lifted, so the carpet stays dry.', 'Vacuum and mop', 'The carpet is cleaned like the floor and may get wet.', 'Only cross', 'The vacuum crosses a carpet only when it has to, with the mop lifted, and does not clean it.', 'Avoid', 'The vacuum does not go onto carpets.']],
      ['carpet_first', ['Carpets first', 'Vacuums the carpets before the other floors.']],
      ['carpet_boost', ['Stronger suction', 'Full suction on carpets.']],
      ['carpet_deep_clean', ['Deep cleaning', 'Goes over a carpet lengthwise and crosswise. Takes longer.']],
      ['carpet_side_brush', ['Side brush on carpets', 'The side brush stays down on carpets. Good for short pile, long pile may tangle in it.']],
      ['carpet_wires', ['Keep away from wires', 'Leaves out wires and small things at the edges of carpets.']],
      ['clean_direction', ['Driving direction', 'Automatic', 'Along the longer side of each room.', 'Along the floorboards', 'Follows the floor direction set in the Roborock app.', 'Crosswise', 'Each clean goes at right angles to the one before. Takes longer.']],
      ['remove_mop', ['Leave the mops at the dock', 'Takes the mops off before a clean that only vacuums or starts with carpets.']],
      ['side_brush_reach', ['Extending side brush', 'Reaches into corners.']],
      ['mop_reach', ['Extending mop', 'Mops closer to walls.']],
      ['gap_clean', ['Narrow gaps', 'The side brush reaches into gaps under appliances.']],
      ['mop_again', ['Mop dirty places again', 'Washes the mop and mops a dirty place once more.']],
      ['heavy_dirt', ['Heavy dirt', 'Cleans more thoroughly where it sees heavy dirt or stains.']],
      ['pet_things', ['Around pet things', 'Stronger suction around pet things marked on the map.']],
      ['collision', ['Fewer collisions', 'Off', 'Cleans closest to walls and furniture and may touch them.', 'Balanced', 'Careful', 'Keeps away from furniture and may leave places around it.']],
      ['volume', ['Volume']],
      ['voice_assistant', ['Voice assistant', 'The vacuum listens for voice commands, and Roborock collects and uses the voice recordings. Not available in every language.']],
      ['assistant_light', ['Voice assistant light', 'It is also lit while the assistant waits for a command.']],
      ['child_lock', ['Child lock', 'The buttons do nothing while the vacuum stands. While it moves, any of them stops it.']],
      ['button_light', ['Button lights']],
      ['status_light', ['Status light', 'A light on the vacuum shows what it is doing.']],
      ['off_peak', ['Off-peak charging', 'Charges fully only in the chosen hours. Outside them it may stand on the dock without charging.', 'Off', 'At set hours']],
      ['offline_map', ['Position with an empty battery', 'If the vacuum runs flat away from the dock, the map shows where it stopped.']],
      ['dnd', ['Do not disturb', 'The vacuum is quieter in the chosen hours every day.', 'Off', 'At set hours']],
      ['dnd_vol', ['Quieter voice', 'The vacuum speaks more quietly than usual.']],
      ['dnd_led', ['Dimmed lights']],
      ['dnd_dust', ['No emptying of the bin']],
      ['dnd_dry', ['No mop drying']],
      ['dnd_resume', ['No resuming of a clean', 'After recharging the vacuum does not go on with the clean by itself.']],
      ['obstacle_recognition', ['Recognition', 'The vacuum recognizes obstacles with its camera and avoids them. Turning it off turns photos off too. Turn them on again separately.']],
      ['pet_care', ['Careful around pets', 'Keeps away from pets and their mess. Turning it off turns pet photos off too.']],
      ['fill_light', ['Fill light', 'Comes on by itself in the dark. Without it the vacuum recognizes obstacles less well.']],
      ['obstacle_photos', ['Obstacle photos', 'The vacuum takes photos of what it avoids. Photos saved in Home Assistant stay. Turning it off turns pet photos off too.']],
      ['pet_photos', ['Pet photos', 'The vacuum takes photos of pets it meets during a clean.']],
    ],
    pl: [
      ['carpet_mode', ['Na dywanach', 'Tylko odkurzaj', 'Mop jest uniesiony, więc dywan pozostaje suchy.', 'Odkurzaj i mopuj', 'Dywan jest sprzątany jak podłoga i może się zamoczyć.', 'Tylko przejeżdżaj', 'Robot wjeżdża na dywan tylko, gdy musi, z uniesionym mopem, i go nie sprząta.', 'Omijaj', 'Robot nie wjeżdża na dywany.']],
      ['carpet_first', ['Najpierw dywany', 'Robot odkurza dywany przed resztą podłóg.']],
      ['carpet_boost', ['Mocniejsze ssanie', 'Na dywanach robot ssie z pełną mocą.']],
      ['carpet_deep_clean', ['Dokładne czyszczenie', 'Robot przejeżdża dywan wzdłuż i wszerz. Trwa dłużej.']],
      ['carpet_side_brush', ['Szczotka boczna na dywanach', 'Szczotka nie unosi się na dywanie. Dobre przy krótkim włosiu, długie może się wkręcić.']],
      ['carpet_wires', ['Omijanie kabli przy dywanach', 'Robot omija kable i drobne rzeczy przy brzegach dywanów.']],
      ['clean_direction', ['Kierunek jazdy', 'Automatyczny', 'Wzdłuż dłuższego boku pokoju.', 'Wzdłuż desek', 'Zgodnie z kierunkiem podłogi ustawionym w aplikacji Roborock.', 'Na krzyż', 'Każde sprzątanie idzie w poprzek poprzedniego. Trwa dłużej.']],
      ['remove_mop', ['Odpinanie mopów', 'Robot zostawia mopy w stacji, gdy tylko odkurza albo zaczyna od dywanów.']],
      ['side_brush_reach', ['Wysuwana szczotka', 'Sięga w narożniki.']],
      ['mop_reach', ['Wysuwany mop', 'Myje bliżej ścian.']],
      ['gap_clean', ['Szczeliny', 'Szczotka boczna sięga w szczeliny pod sprzętami.']],
      ['mop_again', ['Ponowne mopowanie', 'Robot myje mop i jeszcze raz przeciera brudne miejsce.']],
      ['heavy_dirt', ['Mocne zabrudzenia', 'Robot dokładniej sprząta tam, gdzie widzi duży brud lub plamy.']],
      ['pet_things', ['Okolice rzeczy zwierząt', 'Mocniejsze ssanie wokół rzeczy zwierząt zaznaczonych na mapie.']],
      ['collision', ['Mniej zderzeń', 'Wyłączone', 'Robot sprząta najbliżej ścian i mebli, może ich dotykać.', 'Zrównoważone', 'Ostrożne', 'Robot trzyma się dalej od mebli i może pominąć miejsca wokół nich.']],
      ['volume', ['Głośność']],
      ['voice_assistant', ['Asystent głosowy', 'Robot słucha poleceń głosowych, a nagrania głosu zbiera i przetwarza Roborock. Nie działa w każdym języku.']],
      ['assistant_light', ['Dioda asystenta głosowego', 'Świeci także wtedy, gdy asystent czeka na polecenie.']],
      ['child_lock', ['Blokada przycisków', 'Przyciski nie działają, gdy robot stoi. Gdy jedzie, każdy z nich go zatrzyma.']],
      ['button_light', ['Podświetlenie przycisków']],
      ['status_light', ['Dioda stanu', 'Światło na robocie pokazuje, co robi.']],
      ['off_peak', ['Ładowanie poza szczytem', 'Robot ładuje się do pełna tylko w wybranych godzinach. Poza nimi może stać w stacji i się nie ładować.', 'Wyłączone', 'W wybranych godzinach']],
      ['offline_map', ['Pozycja po rozładowaniu', 'Gdy robot rozładuje się poza stacją, mapa pokaże, gdzie stanął.']],
      ['dnd', ['Nie przeszkadzać', 'Codziennie w wybranych godzinach robot zachowuje się ciszej.', 'Wyłączone', 'W wybranych godzinach']],
      ['dnd_vol', ['Cichszy głos', 'Robot mówi ciszej niż zwykle.']],
      ['dnd_led', ['Przyciemnione światła']],
      ['dnd_dust', ['Bez opróżniania pojemnika']],
      ['dnd_dry', ['Bez suszenia mopa']],
      ['dnd_resume', ['Bez wznawiania sprzątania', 'Po doładowaniu robot sam nie wraca do przerwanego sprzątania.']],
      ['obstacle_recognition', ['Rozpoznawanie', 'Robot rozpoznaje przeszkody kamerą i je omija. Wyłączenie wyłącza też zdjęcia. Potem trzeba je włączyć osobno.']],
      ['pet_care', ['Ostrożnie przy zwierzętach', 'Robot trzyma się dalej od zwierząt i ich odchodów. Wyłączenie wyłącza też zdjęcia zwierząt.']],
      ['fill_light', ['Doświetlanie', 'Światło włącza się samo, gdy jest ciemno. Bez niego robot gorzej rozpoznaje przeszkody.']],
      ['obstacle_photos', ['Zdjęcia przeszkód', 'Robot robi zdjęcia tego, co omija. Zdjęcia zapisane w Home Assistancie zostają. Wyłączenie wyłącza też zdjęcia zwierząt.']],
      ['pet_photos', ['Zdjęcia zwierząt', 'Robot fotografuje zwierzęta spotkane podczas sprzątania.']],
    ],
  };
  it.each(['en', 'pl'] as const)('every row of carpets, floors, the vacuum itself and its camera has its words (%s)', (language) => {
    const say = createTranslator(language);
    const groups = { ...liveCarpetSettings.device_settings, ...liveFloorSettings.device_settings, ...liveRobotSettings.device_settings, ...liveCameraSettings.device_settings };
    const rows = [...groups.carpet.rows, ...groups.floor.rows, ...groups.robot.rows, ...groups.camera.rows] as DeviceSettingRow[];
    const said = (one: DeviceSettingRow): string[] => [
      deviceName(one.key, say),
      deviceNote(one.key, say, rows),
      ...(isSwitch(one.key) || one.key === 'volume' ? [] : deviceOptions(one, say).flatMap(({ label, note }) => [label, note])),
    ].filter((text) => text !== undefined);
    expect(rows.map((one) => [one.key, said(one)])).toEqual(WORDS[language]);
  });

  it('the first level of fewer collisions has other words where the robot has only two', () => {
    const three = row('collision', '1', ['0', '1', '2']);
    const two = row('collision', '1', ['1', '2']);
    expect([deviceRowText(three, t), deviceRowText(two, t)]).toEqual(['Balanced', 'Thorough']);
    expect(deviceOptions(two, t)).toEqual([
      { option: '1', label: 'Thorough', note: 'Cleans close to furniture and may touch it lightly.' },
      { option: '2', label: 'Careful', note: 'Keeps away from furniture and may leave places around it.' },
    ]);
    expect(deviceRowText(two, createTranslator('pl'))).toBe('Dokładne');
    // Without the levels it offers nobody can tell.
    expect(deviceRowText(row('collision', '1'), t)).toBe('Balanced');
  });

  it('a note is there only for a setting that has one, and a reason only where the card has its words', () => {
    expect(deviceNote('smart_wash', t)).toBeUndefined();
    expect(deviceNote('clean_tray', t)).toBe('Cleans the tray where the mop is washed. Takes about a minute.');
    expect(['task_running', 'recognition_off', 'map_not_saved', 'app_only', 'admins_only', 'something_newer', undefined].map((blocked) => deviceBlockText({ key: 'collision', blocked }, t))).toEqual([
      'Available once the clean is over.',
      'Turn on obstacle recognition first.',
      'Turn on map saving in the Roborock app first.',
      'This can be changed only in the Roborock app.',
      'Only a Home Assistant administrator can change these settings.',
      null,
      null,
    ]);
  });

  it('what goes off with an option of the camera is told only on a vacuum that has it', () => {
    const [recognition, care, light, photos, pets] = liveCameraSettings.device_settings.camera.rows as DeviceSettingRow[];
    const note = (key: string, ...rows: DeviceSettingRow[]) => deviceNote(key, t, rows);
    expect(note('obstacle_recognition', recognition, care, light)).toBe('The vacuum recognizes obstacles with its camera and avoids them.');
    expect(note('obstacle_recognition', recognition, photos)).toContain('Turning it off turns photos off too. Turn them on again separately.');
    expect([note('pet_care', care, photos), note('obstacle_photos', care, photos)]).toEqual([
      'Keeps away from pets and their mess.',
      'The vacuum takes photos of what it avoids. Photos saved in Home Assistant stay.',
    ]);
    expect([note('pet_care', pets), note('obstacle_photos', pets)].map((text) => text!.endsWith('Turning it off turns pet photos off too.'))).toEqual([true, true]);
  });

  const ONLY_APP = ['This can be changed only in the Roborock app.', 'To zmienisz tylko w aplikacji Roborock.'];
  const PHOTOS_APP = ['Photos can be turned on only in the Roborock app, after you agree to them there.', 'Zdjęcia włączysz tylko w aplikacji Roborock, po wyrażeniu zgody.'];
  const RECOGNITION = ['Turn on obstacle recognition first.', 'Najpierw włącz rozpoznawanie przeszkód.'];
  const BUSY = ['Live video waits to be confirmed on the vacuum.', 'Podgląd na żywo czeka na potwierdzenie na robocie.'];
  it.each<[string, string, string[]]>([
    ['recognition_off', 'pet_care', ['Care around pets needs recognition.', 'Ostrożność przy zwierzętach wymaga rozpoznawania.']],
    ['recognition_off', 'obstacle_photos', RECOGNITION],
    ['recognition_off', 'pet_photos', RECOGNITION],
    ['recognition_off', 'collision', RECOGNITION],
    ['app_only', 'obstacle_recognition', ONLY_APP],
    ['app_only', 'pet_care', ONLY_APP],
    ['app_only', 'voice_assistant', ONLY_APP],
    ['app_only', 'obstacle_photos', PHOTOS_APP],
    ['app_only', 'pet_photos', PHOTOS_APP],
    ['photos_off', 'pet_photos', ['Pet photos need obstacle photos.', 'Zdjęcia zwierząt wymagają zdjęć przeszkód.']],
    ['pet_care_off', 'pet_photos', ['Pet photos need “Careful around pets”.', 'Zdjęcia zwierząt wymagają opcji „Ostrożnie przy zwierzętach”.']],
    ['camera_busy', 'obstacle_recognition', BUSY],
    ['camera_busy', 'fill_light', BUSY],
    ['camera_busy', 'pet_photos', BUSY],
  ])('%s at %s has its words, over the row and in the notice', (blocked, key, [en, pl]) => {
    expect(deviceBlockText({ key, blocked }, t)).toBe(en);
    expect(deviceBlockText({ key, blocked }, createTranslator('pl'))).toBe(pl);
    expect(deviceNotice({ code: 'refused', reason: blocked } as ControlAnswer, key, t)).toEqual([`Couldn't change "${deviceName(key, t)}". ${en}`, `refused ${blocked}`]);
  });

  it('only words that say "this" stand at their row, not those that name the photos', () => {
    const own = (key: string, blocked: DeviceSettingRow['blocked']) => saysItself({ key, blocked });
    expect([own('voice_assistant', 'app_only'), own('pet_care', 'app_only'), own('obstacle_recognition', 'app_only')]).toEqual([true, true, true]);
    expect([own('obstacle_photos', 'app_only'), own('pet_photos', 'app_only'), own('pet_care', 'recognition_off'), own('volume', null)]).toEqual([false, false, false, false]);
  });

  it('three options go with a time, two of them with a period', () => {
    expect(timedForm('dry_status', '2')).toBe('time');
    expect(timedForm('dnd', '1')).toEqual({ from: '22:00', to: '07:00', atLeast: 1 });
    expect(timedForm('off_peak', '1')).toEqual({ from: '22:00', to: '06:00', atLeast: 360 });
    for (const [key, option] of [['dry_status', '1'], ['dnd', '0'], ['off_peak', '0'], ['dnd_vol', '1'], ['toString', '1']]) {
      expect([key, timedForm(key, option), takesTime(key, option)]).toEqual([key, undefined, false]);
    }
    expect([takesTime('dry_status', '2'), takesTime('dnd', '1'), takesTime('off_peak', '1')]).toEqual([true, true, true]);
  });

  it('the time is part of the value only where it is used', () => {
    expect(deviceValue(row('dry_status', '2', [], { time: '07:05' }))).toEqual({ option: '2', time: '07:05' });
    expect(deviceValue(row('dry_status', '1', [], { time: '07:05' }))).toEqual({ option: '1' });
    expect(deviceValue(row('dry_status', null))).toBeNull();
  });
});

describe('what the answer to a change says', () => {
  it.each([
    [{ code: 'timeout' }, "The vacuum didn't confirm the change of “When to wash”. Check what is set now.", 'timeout'],
    // The first of the two commands went through.
    [{ code: 'partial', unconfirmed: ['carpet_mode'] }, "The vacuum didn't confirm the change of “When to wash”. Check what is set now.", 'partial'],
    [
      { code: 'refused', reason: 'task_running' },
      'Couldn\'t change "When to wash". Available once the clean is over.',
      'refused task_running',
    ],
    [
      { code: 'refused', reason: 'recognition_off' },
      'Couldn\'t change "When to wash". Turn on obstacle recognition first.',
      'refused recognition_off',
    ],
    [
      { code: 'refused', reason: 'map_not_saved' },
      'Couldn\'t change "When to wash". Turn on map saving in the Roborock app first.',
      'refused map_not_saved',
    ],
    [
      { code: 'rejected', error: 'connection_lost' },
      "The vacuum didn't confirm the change of “When to wash”. Check what is set now.",
      'rejected connection_lost',
    ],
    [{ code: 'refused', reason: 'robot_busy' }, 'Couldn\'t change "When to wash".', 'refused robot_busy'],
    [{ code: 'failed' }, 'Couldn\'t change "When to wash".', 'failed'],
    [{ code: 'unavailable' }, 'The change of "When to wash" was not sent. Try again.', 'unavailable'],
    [{ code: 'busy' }, 'The vacuum is busy. Try again in a moment.', 'busy'],
    [{ code: 'rejected', error: 'invalid_format' }, "The command did not work. Try again.", 'rejected invalid_format'],
    [{ code: 'not_allowed' }, "The command did not work. Try again.", 'not_allowed'],
  ] as [ControlAnswer | ControlRejected, string, string][])('%j', (answer, text, why) => {
    expect(deviceNotice(answer, 'smart_wash', t)).toEqual([text, why]);
  });

  it('nothing of ok', () => {
    expect(deviceNotice({ code: 'ok' }, 'smart_wash', t)).toBeNull();
  });
});

describe('useDeviceSettings', () => {
  let ws: ReturnType<typeof pendingWS>;
  let reads: DeviceReads;
  let target: HTMLElement;
  /** What the hook gave in each render. */
  let asking: boolean[];
  const unasked = row('dry_time', null, [], { status: 'unasked' });
  type Props = { open?: boolean; epoch?: number; entityId?: string; group?: DeviceSettingsGroup; forgotten?: boolean; live?: object };
  let hass: ReturnType<typeof fakeHass>;
  function Probe({ open = true, epoch = 0, entityId = VACUUM, group = 'dock', forgotten, live }: Props) {
    reads = useDeviceSettings(hass, entityId, group, open, epoch, forgotten, live);
    asking.push(deviceRowStands(unasked, reads) === 'reading');
    return null;
  }
  const show = async (props: Props = {}) => {
    target = await mount(<Probe {...props} />);
  };
  const again = (props: Props = {}) => act(() => render(<Probe {...props} />, target));
  const sent = () => ws.calls.map((call) => call.message);
  const answer = (index: number, data: unknown) => settle(() => ws.calls[index].resolve(data));
  const ask = { type: DEVICE_SETTINGS, entity_id: VACUUM, group: 'dock' };

  beforeEach(() => {
    ws = pendingWS();
    hass = fakeHass({ callWS: ws.callWS });
    asking = [];
    vi.spyOn(console, 'debug').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('asks once as the tab opens, and nothing on a render or a new hass', async () => {
    await show();
    expect(sent()).toEqual([ask]);
    hass = { ...hass };
    await again();
    await answer(0, { code: 'ok' });
    await again();
    expect(sent()).toHaveLength(1);
    expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: settings of %s: asking for the values', 'dock');
    expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: settings of %s: asked, %s', 'dock', 'ok');
  });

  it('asks once more when rows that were read turn to unasked, as after a reload', async () => {
    // As the group opens they belong to its own request.
    await show({ forgotten: true });
    await answer(0, { code: 'ok' });
    await again({ forgotten: true });
    await again({ forgotten: false });
    expect(sent()).toHaveLength(1);
    await again({ forgotten: true });
    expect(sent()).toEqual([ask, ask]);
    expect(deviceRowStands(unasked, reads)).toBe('reading');
    await answer(1, { code: 'ok' });
    await again({ forgotten: true });
    expect(sent()).toHaveLength(2);
  });

  it('asks once more after a request that brought nothing, when a later live payload still has unasked rows', async () => {
    const first = {};
    await show({ forgotten: true, live: first });
    await answer(0, { code: 'unavailable' });
    // The payload it went with is no later one, and with the values there is nothing to ask for.
    await again({ forgotten: true, live: first });
    await again({ forgotten: false, live: {} });
    expect(sent()).toHaveLength(1);
    await again({ epoch: 1, forgotten: true, live: first });
    await answer(1, { code: 'unavailable' });
    expect(sent()).toHaveLength(2);
    await again({ epoch: 1, forgotten: true, live: {} });
    expect(sent()).toHaveLength(3);
    expect(deviceRowStands(unasked, reads)).toBe('reading');
    expect(console.debug).toHaveBeenCalledWith('roborock-dashboard-card: settings of %s: asked once more, the first request brought nothing', 'dock');
    // The first push can still be that of before the reload: once more, then no longer.
    await answer(2, { code: 'unavailable' });
    await again({ epoch: 1, forgotten: true, live: {} });
    expect(sent()).toHaveLength(4);
    await answer(3, { code: 'unavailable' });
    await again({ epoch: 1, forgotten: true, live: {} });
    await again({ epoch: 1, forgotten: true, live: {} });
    expect(sent()).toHaveLength(4);
    // Closed and opened again, as in a second reload.
    await again({ epoch: 1, open: false, forgotten: true, live: {} });
    await again({ epoch: 1, forgotten: true, live: {} });
    expect(sent()).toHaveLength(5);
    await answer(4, { code: 'unavailable' });
    await again({ epoch: 1, forgotten: true, live: {} });
    expect(sent()).toHaveLength(6);
  });

  it('asks as often again after the next reload with the group still open', async () => {
    await show({ forgotten: true, live: {} });
    for (let index = 0; index < 4; index += 1) {
      await answer(Math.min(index, 2), { code: 'unavailable' });
      await again({ forgotten: true, live: {} });
    }
    expect(sent()).toHaveLength(3);
    await again({ forgotten: false, live: {} });
    await again({ forgotten: true, live: {} });
    expect(sent()).toHaveLength(4);
    await answer(3, { code: 'unavailable' });
    await again({ forgotten: true, live: {} });
    expect(sent()).toHaveLength(5);
  });

  it('asks once more also when the push came before the answer, and not after an ok', async () => {
    await show({ forgotten: true, live: {} });
    await again({ forgotten: true, live: {} });
    expect(sent()).toHaveLength(1);
    await answer(0, { code: 'unavailable' });
    expect(sent()).toHaveLength(2);
    await again({ epoch: 1, forgotten: true, live: {} });
    await answer(2, { code: 'ok' });
    await again({ epoch: 1, forgotten: true, live: {} });
    expect(sent()).toHaveLength(3);
  });

  it('sends one request for rows that turn to unasked as the group opens, or after one that brought nothing', async () => {
    await show({ open: false, forgotten: false, live: {} });
    await again({ forgotten: true, live: {} });
    expect(sent()).toHaveLength(1);
    await again({ epoch: 1, forgotten: false, live: {} });
    await answer(1, { code: 'unavailable' });
    await again({ epoch: 1, forgotten: true, live: {} });
    expect(sent()).toHaveLength(3);
  });

  it('asks nothing for rows of a group that is not on screen, nor twice for another one', async () => {
    await show({ open: false, forgotten: false });
    await again({ open: false, forgotten: true });
    expect(sent()).toEqual([]);
    await again({ forgotten: false });
    expect(sent()).toHaveLength(1);
    await again({ group: 'floor', forgotten: true });
    expect(sent()).toHaveLength(2);
  });

  it('asks nothing while it cannot be seen, says nothing failed, and asks once on each return', async () => {
    await show({ open: false });
    await again({ open: false, epoch: 1 });
    expect(sent()).toEqual([]);
    expect(asking).not.toContain(false);
    await again({ epoch: 1 });
    await answer(0, { code: 'ok' });
    await again({ open: false, epoch: 1 });
    await again({ epoch: 1 });
    expect(sent()).toHaveLength(2);
  });

  it('asks on a new connection with the tab open, and for another vacuum', async () => {
    await show();
    await again({ epoch: 1 });
    expect(sent()).toHaveLength(2);
    await again({ epoch: 1, entityId: 'vacuum.other' });
    expect(sent()[2]).toEqual({ ...ask, entity_id: 'vacuum.other' });
  });

  it('asks for another group once as it opens, and again for the first one', async () => {
    await show();
    await again({ group: 'floor' });
    await again({ group: 'floor' });
    // Read from its first render on, also while the answer for the other group is out.
    expect(asking.at(-1)).toBe(true);
    await answer(0, { code: 'ok' });
    expect(asking.at(-1)).toBe(true);
    await answer(1, { code: 'ok' });
    expect(asking.at(-1)).toBe(false);
    await again();
    expect(sent()).toEqual([ask, { ...ask, group: 'floor' }, ask]);
  });

  it('reads anew on the way back to a group before the one between was answered', async () => {
    await show();
    await answer(0, { code: 'ok' });
    expect(asking.at(-1)).toBe(false);
    await again({ group: 'floor' });
    await again();
    expect(asking.at(-1)).toBe(true);
    // The late answer for the other group is none for this one.
    await answer(1, { code: 'ok' });
    expect(asking.at(-1)).toBe(true);
    await answer(2, { code: 'ok' });
    expect(asking.at(-1)).toBe(false);
  });

  it('ends the retries of a group with it', async () => {
    await show();
    await act(() => reads.retry('dry_time'));
    await again({ group: 'floor' });
    await again();
    await answer(3, { code: 'ok' });
    expect(deviceRowStands(row('dry_time', null), reads)).toBe('unread');
    await act(() => reads.retry('dry_time'));
    expect(sent()).toHaveLength(5);
  });

  it('asks on a connection that replaces the one before, without a word from it', async () => {
    await show();
    hass = { ...hass, connection: { ...hass.connection! } };
    await again();
    expect(sent()).toEqual([ask, ask]);
    // The late answer to the first is none of the second.
    await answer(0, { code: 'ok' });
    expect(asking.at(-1)).toBe(true);
    await answer(1, { code: 'ok' });
    expect(asking.at(-1)).toBe(false);
  });

  it('a row nobody asked for is being read from the first render until the answer', async () => {
    await show();
    expect(new Set(asking)).toEqual(new Set([true]));
    await answer(0, { code: 'ok' });
    expect(asking.at(-1)).toBe(false);
    // A new connection asks again, from its first render.
    const seen = asking.length;
    await again({ epoch: 1 });
    expect(new Set(asking.slice(seen))).toEqual(new Set([true]));
  });

  it.each([{ code: 'unavailable' }, { code: 'busy' }])('%j leaves no dash for ever', async (data) => {
    await show();
    await answer(0, data);
    expect(deviceRowStands(unasked, reads)).toBe('unread');
  });

  it('nor does a rejection', async () => {
    await show();
    await settle(() => ws.calls[0].reject({ code: 'unknown_command' }));
    expect(deviceRowStands(unasked, reads)).toBe('unread');
  });

  it('the late answer of an older request ends nothing of the newer one', async () => {
    await show();
    await again({ epoch: 1 });
    await answer(0, { code: 'ok' });
    expect(deviceRowStands(unasked, reads)).toBe('reading');
    await answer(1, { code: 'ok' });
    expect(deviceRowStands(unasked, reads)).toBe('unread');
  });

  it('nor does one of before the tab was closed', async () => {
    await show();
    await again({ open: false });
    await again();
    await answer(0, { code: 'ok' });
    expect(deviceRowStands(unasked, reads)).toBe('reading');
  });

  it('a retry asks for its row alone, once until it is answered', async () => {
    await show();
    await answer(0, { code: 'ok' });
    const unread = row('dry_time', null);
    expect(deviceRowStands(unread, reads)).toBe('unread');
    await act(() => reads.retry('dry_time'));
    await act(() => reads.retry('dry_time'));
    expect(sent().slice(1)).toEqual([{ ...ask, row: 'dry_time' }]);
    expect(deviceRowStands(unread, reads)).toBe('reading');
    // The others stay as they are.
    expect(deviceRowStands(row('cleaning_fluid', null), reads)).toBe('unread');
    await answer(1, { code: 'busy' });
    expect(deviceRowStands(unread, reads)).toBe('unread');
    await act(() => reads.retry('dry_time'));
    expect(sent()).toHaveLength(3);
  });

  it('a retry stays out while the group is asked for once more', async () => {
    await show({ live: {} });
    await answer(0, { code: 'unavailable' });
    await act(() => reads.retry('dry_time'));
    expect(sent()).toHaveLength(2);
    await again({ forgotten: true, live: {} });
    expect(sent()).toHaveLength(3);
    expect([...reads.retrying]).toEqual(['dry_time']);
    await act(() => reads.retry('dry_time'));
    expect(sent()).toHaveLength(3);
    await answer(1, { code: 'ok' });
    expect([...reads.retrying]).toEqual([]);
  });

  it('a retry on a new connection does not wait for one of the old', async () => {
    await show();
    await act(() => reads.retry('dry_time'));
    await again({ epoch: 1 });
    await answer(2, { code: 'ok' });
    expect(deviceRowStands(row('dry_time', null), reads)).toBe('unread');
    await act(() => reads.retry('dry_time'));
    expect(sent().at(-1)).toEqual({ ...ask, row: 'dry_time' });
    expect(sent()).toHaveLength(4);
  });

  it('a known value stays, also while it is asked for, and `reading` is a dash', async () => {
    await show();
    expect(deviceRowStands(row('dry_time', '7200'), reads)).toBe('value');
    await answer(0, { code: 'ok' });
    expect(deviceRowStands(row('dry_time', null, [], { status: 'reading' }), reads)).toBe('reading');
  });
});
