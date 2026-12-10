import { TestBed } from '@angular/core/testing';
import { TimerSoundService } from './timer-sound.service';

describe('TimerSoundService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
  });

  it('should be enabled by default and remember the toggle', () => {
    const service = TestBed.inject(TimerSoundService);
    expect(service.enabled()).toBe(true);

    service.toggle();
    expect(service.enabled()).toBe(false);
    expect(localStorage.getItem('fitness.timerSound.enabled')).toBe('0');
  });

  it('should read the stored preference on start', () => {
    localStorage.setItem('fitness.timerSound.enabled', '0');
    const service = TestBed.inject(TimerSoundService);
    expect(service.enabled()).toBe(false);
  });

  it('should vibrate on beep when enabled and stay silent when muted', () => {
    const vibrate = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    const service = TestBed.inject(TimerSoundService);

    service.beep(); // no AudioContext in the test browser - must not throw
    expect(vibrate).toHaveBeenCalledTimes(1);

    service.setEnabled(false);
    service.beep();
    expect(vibrate).toHaveBeenCalledTimes(1);
  });
});
