import { button, mount } from '../testing/fake-hass';
import { Back } from './back';

const back = (onBack = () => {}) => <Back text="Schedule" label="Back to Schedule" onBack={onBack} />;

describe('the way back to a list', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('shows the tab, is named as the way back to it, and goes there on a tap', async () => {
    const onBack = vi.fn();
    const root = await mount(back(onBack));
    const shown = button(root, 'Schedule')!;
    expect(shown.getAttribute('aria-label')).toBe('Back to Schedule');
    expect(shown.querySelector('svg.icon')).not.toBeNull();
    shown.click();
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('takes a focus that was lost, and none that the user has elsewhere', async () => {
    const place = () => document.body.appendChild(document.createElement('div'));
    const first = await mount(back(), place());
    expect(document.activeElement).toBe(first.querySelector('.back'));
    const other = document.body.appendChild(document.createElement('button'));
    other.focus();
    await mount(back(), place());
    expect(document.activeElement).toBe(other);
  });
});
