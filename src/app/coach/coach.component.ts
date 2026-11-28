import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { CoachService } from './coach.service';
import { NotificationService } from '../notification/notification.service';
import { MarkdownPipe } from './markdown.pipe';
import {
  ChatMessage,
  CoachDebugInfo,
  CoachProfile,
  CoachStatus,
  PlannedExercise,
  PlannedWorkout,
} from './models/coach';

export type CoachTab = 'planner' | 'chat' | 'profile';

export interface DebugExchange {
  id: number;
  endpoint: 'plan-workout' | 'chat';
  timestamp: string;
  info: CoachDebugInfo;
}

@Component({
  selector: 'app-coach',
  imports: [FormsModule, MarkdownPipe],
  templateUrl: './coach.component.html',
  styleUrl: './coach.component.css',
})
export class CoachComponent implements OnInit {
  private readonly coachService = inject(CoachService);
  private readonly notificationService = inject(NotificationService);
  private readonly router = inject(Router);

  activeTab = signal<CoachTab>('planner');
  status = signal<CoachStatus | null>(null);
  debugMode = signal<boolean>(false);
  debugLogs = signal<DebugExchange[]>([]);
  private nextDebugId = 1;

  // Planner state
  planPrompt = '';
  planDurationMinutes = 45;
  isGeneratingPlan = signal<boolean>(false);
  isApplyingPlan = signal<boolean>(false);
  generatedPlan = signal<PlannedWorkout | null>(null);
  planError = signal<string | null>(null);

  readonly quickPrompts: readonly { label: string; prompt: string; duration: number }[] = [
    {
      label: 'Sobota — Klatka (45 min)',
      prompt: 'Zaplanuj mój sobotni fundament w klatce ze sztangą, uwzględniając progresję ciężarów i jutrzejszy bieg.',
      duration: 45,
    },
    {
      label: 'Czwartek — Siłownia (45 min)',
      prompt: 'Zaplanuj czwartkowy trening na siłowni (klatka + nogi + plecy + barki) z progresją ciężarów.',
      duration: 45,
    },
    {
      label: 'Poniedziałek — Dom (25 min)',
      prompt: 'Zaplanuj krótki trening w domu z hantlami (ramiona, barki, uzupełnienie klatki).',
      duration: 25,
    },
  ];

  // Chat state
  chatMessages = signal<ChatMessage[]>([]);
  chatInput = '';
  isSendingChat = signal<boolean>(false);
  chatError = signal<string | null>(null);

  readonly quickQuestions: readonly string[] = [
    'Oceń moją objętość na partie mięśniowe z ostatnich 90 dni i wskaż braki.',
    'W których ćwiczeniach mam stagnację i o ile powinienem zwiększyć ciężar?',
    'Jak dopasować treningi siłowe do pływania i biegania w moim grafiku?',
  ];

  // Profile state
  profile: CoachProfile = {
    goal: '',
    weeklySchedule: '',
    equipmentNotes: '',
    injuriesNotes: '',
    preferredDurationMinutes: 45,
    customInstructions: '',
  };
  isLoadingProfile = signal<boolean>(false);
  isSavingProfile = signal<boolean>(false);

  ngOnInit(): void {
    this.loadStatus();
    this.loadProfile();
  }

  loadStatus(): void {
    this.coachService.getStatus().subscribe({
      next: (s) => this.status.set(s),
      error: () => this.status.set(null),
    });
  }

  loadProfile(): void {
    this.isLoadingProfile.set(true);
    this.coachService.getProfile().subscribe({
      next: (p) => {
        this.profile = {
          goal: p.goal ?? '',
          weeklySchedule: p.weeklySchedule ?? '',
          equipmentNotes: p.equipmentNotes ?? '',
          injuriesNotes: p.injuriesNotes ?? '',
          preferredDurationMinutes: p.preferredDurationMinutes || 45,
          customInstructions: p.customInstructions ?? '',
        };
        this.planDurationMinutes = this.profile.preferredDurationMinutes;
        this.isLoadingProfile.set(false);
      },
      error: () => {
        this.isLoadingProfile.set(false);
      },
    });
  }

  saveProfile(): void {
    if (this.isSavingProfile()) return;
    this.isSavingProfile.set(true);
    this.coachService.saveProfile(this.profile).subscribe({
      next: (saved) => {
        this.profile = { ...saved };
        this.planDurationMinutes = saved.preferredDurationMinutes || 45;
        this.isSavingProfile.set(false);
        this.notificationService.showSuccess('Profil treningowy został zapisany.');
      },
      error: (err) => {
        console.error('Error saving coach profile:', err);
        this.isSavingProfile.set(false);
        this.notificationService.showError('Nie udało się zapisać profilu treningowego.');
      },
    });
  }

  useQuickPrompt(item: { prompt: string; duration: number }): void {
    this.planPrompt = item.prompt;
    this.planDurationMinutes = item.duration;
  }

  generatePlan(): void {
    if (this.isGeneratingPlan()) return;
    this.planError.set(null);
    this.isGeneratingPlan.set(true);

    this.coachService
      .planWorkout({
        prompt: this.planPrompt.trim() || 'Zaplanuj mój kolejny trening siłowy.',
        durationMinutes: this.planDurationMinutes || 45,
        lookbackDays: 90,
        debug: this.debugMode(),
      })
      .subscribe({
        next: (plan) => {
          this.generatedPlan.set(plan);
          if (plan.debug) {
            this.recordDebug('plan-workout', plan.debug);
          }
          this.isGeneratingPlan.set(false);
        },
        error: (err) => {
          console.error('Error generating plan:', err);
          this.planError.set(
            err?.error?.message || err?.message || 'Nie udało się wygenerować planu treningowego.',
          );
          this.isGeneratingPlan.set(false);
        },
      });
  }

  applyGeneratedPlan(): void {
    const plan = this.generatedPlan();
    if (!plan || this.isApplyingPlan()) return;

    this.isApplyingPlan.set(true);
    this.coachService.applyPlan(plan).subscribe({
      next: (createdWorkout) => {
        this.isApplyingPlan.set(false);
        this.notificationService.showSuccess(`Zapisano zaplanowany trening: ${createdWorkout.title}`);
        this.router.navigate(['/workouts/detail'], {
          queryParams: { workoutId: createdWorkout.id },
        });
      },
      error: (err) => {
        console.error('Error applying plan:', err);
        this.isApplyingPlan.set(false);
        this.notificationService.showError('Nie udało się zapisać zaplanowanego treningu.');
      },
    });
  }

  formatSetsSummary(ex: PlannedExercise): string {
    if (!ex.sets || ex.sets.length === 0) return '—';
    return ex.sets
      .map((s) => {
        if (s.durationSeconds && s.durationSeconds > 0) {
          return `${s.durationSeconds}s`;
        }
        return `${s.weightKg}kg × ${s.reps}`;
      })
      .join(', ');
  }

  askQuickQuestion(question: string): void {
    this.chatInput = question;
    this.sendChatMessage();
  }

  sendChatMessage(): void {
    const text = this.chatInput.trim();
    if (!text || this.isSendingChat()) return;

    const history = [...this.chatMessages()];
    this.chatMessages.set([...history, { role: 'user', content: text }]);
    this.chatInput = '';
    this.chatError.set(null);
    this.isSendingChat.set(true);

    this.coachService
      .chat({
        message: text,
        history,
        lookbackDays: 90,
        debug: this.debugMode(),
      })
      .subscribe({
        next: (res) => {
          this.chatMessages.update((msgs) => [...msgs, { role: 'model', content: res.reply }]);
          if (res.debug) {
            this.recordDebug('chat', res.debug);
          }
          this.isSendingChat.set(false);
        },
        error: (err) => {
          console.error('Error sending chat message:', err);
          this.chatError.set(
            err?.error?.message || err?.message || 'Nie udało się uzyskać odpowiedzi od trenera AI.',
          );
          this.isSendingChat.set(false);
        },
      });
  }

  clearChat(): void {
    this.chatMessages.set([]);
    this.chatError.set(null);
  }

  toggleDebugMode(): void {
    this.debugMode.update((v) => !v);
  }

  clearDebugLogs(): void {
    this.debugLogs.set([]);
  }

  private recordDebug(endpoint: 'plan-workout' | 'chat', info: CoachDebugInfo): void {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const timestamp = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    this.debugLogs.update((prev) => [
      { id: this.nextDebugId++, endpoint, timestamp, info },
      ...prev,
    ]);
  }
}
