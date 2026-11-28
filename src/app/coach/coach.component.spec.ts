import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import { CoachComponent } from './coach.component';
import { CoachService } from './coach.service';
import { PlannedWorkout } from './models/coach';

describe('CoachComponent', () => {
  let component: CoachComponent;
  let fixture: ComponentFixture<CoachComponent>;
  let coachService: CoachService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CoachComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    coachService = TestBed.inject(CoachService);
    vi.spyOn(coachService, 'getStatus').mockReturnValue(
      of({ configured: true, model: 'gemini-2.5-flash' }),
    );
    vi.spyOn(coachService, 'getProfile').mockReturnValue(
      of({
        goal: 'Masa',
        weeklySchedule: 'Czw/Sob siłownia',
        equipmentNotes: 'Klatka',
        injuriesNotes: '',
        preferredDurationMinutes: 45,
        customInstructions: '',
      }),
    );

    fixture = TestBed.createComponent(CoachComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create and load status and profile', () => {
    expect(component).toBeTruthy();
    expect(component.status()?.configured).toBe(true);
    expect(component.profile.goal).toBe('Masa');
  });

  it('should generate a workout plan and apply it as PLANNED workout', () => {
    const plan: PlannedWorkout = {
      title: 'Fundament — Sobota',
      coachSummary: 'Dokładamy +2.5 kg na OHP.',
      exercises: [
        {
          exerciseId: 11,
          exerciseName: 'barbell military press',
          targetMuscle: 'delts',
          equipmentCategory: 'barbell',
          restTimerSeconds: 120,
          sets: [
            { weightKg: 32.5, reps: 8 },
            { weightKg: 32.5, reps: 7 },
          ],
        },
      ],
    };

    const planSpy = vi.spyOn(coachService, 'planWorkout').mockReturnValue(of(plan));
    const applySpy = vi.spyOn(coachService, 'applyPlan').mockReturnValue(
      of({ id: 505, title: 'Fundament — Sobota', status: 'PLANNED' }),
    );
    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    component.planPrompt = 'Sobota w klatce';
    component.generatePlan();
    fixture.detectChanges();

    expect(planSpy).toHaveBeenCalled();
    expect(component.generatedPlan()?.title).toBe('Fundament — Sobota');

    component.applyGeneratedPlan();
    expect(applySpy).toHaveBeenCalledWith(plan);
    expect(navSpy).toHaveBeenCalledWith(['/workouts/detail'], { queryParams: { workoutId: 505 } });
  });

  it('should send chat message and append model reply and debug trace when debugMode is on', () => {
    const chatSpy = vi.spyOn(coachService, 'chat').mockReturnValue(
      of({
        reply: 'Świetny progres!',
        model: 'gemini-3.8-flash',
        debug: {
          model: 'gemini-3.8-flash',
          durationMs: 250,
          promptTokenCount: 800,
          candidatesTokenCount: 40,
          totalTokenCount: 840,
          systemInstruction: 'System prompt',
          sentMessages: [{ role: 'user', content: 'Jak mój progres?' }],
          rawResponse: 'Świetny progres!',
        },
      }),
    );

    component.toggleDebugMode();
    expect(component.debugMode()).toBe(true);

    component.chatInput = 'Jak mój progres?';
    component.sendChatMessage();
    fixture.detectChanges();

    expect(chatSpy).toHaveBeenCalledWith(expect.objectContaining({ debug: true }));
    expect(component.chatMessages().length).toBe(2);
    expect(component.chatMessages()[1].content).toBe('Świetny progres!');
    expect(component.debugLogs().length).toBe(1);
    expect(component.debugLogs()[0].info.totalTokenCount).toBe(840);
  });
});
