import { ExerciseImagePipe } from '../../exercise/exercise-image.pipe';
import { Component, OnInit, OnDestroy, inject, signal, computed } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { WorkoutService, SaveSetRequest } from '../workout.service';
import { Workout, WorkoutExercise, WorkoutSet } from '../models/workout';
import { TrackingType } from '../../exercise/models/exercise';
import { ExerciseService } from '../../exercise/exercise.service';
import { NotificationService } from '../../notification/notification.service';
import { TimerSoundService } from '../timer-sound.service';

/** An editable cell of a set row. */
export type SetField = 'weight' | 'reps' | 'duration' | 'distance';

/** Same fallback the API uses when a user has no default rest time configured. */
const DEFAULT_REST_SECONDS = 60;

@Component({
  selector: 'app-workout-detail',
  imports: [RouterLink, DatePipe, FormsModule, ExerciseImagePipe],
  templateUrl: './workout-detail.component.html',
  styleUrl: './workout-detail.component.css',
})
export class WorkoutDetailComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly workoutService = inject(WorkoutService);
  private readonly exerciseService = inject(ExerciseService);
  private readonly notificationService = inject(NotificationService);
  readonly timerSound = inject(TimerSoundService);

  workoutId = signal<number | null>(null);
  workout = signal<Workout | null>(null);
  isLoading = signal<boolean>(false);
  errorMessage = signal<string | null>(null);

  /** All workouts of the user, newest first (same order as the list page). Used for prev/next. */
  workoutList = signal<Workout[]>([]);
  /** Older workout than the current one, or null when this is the oldest. */
  previousWorkout = computed<Workout | null>(() => {
    const list = this.workoutList();
    const idx = list.findIndex((w) => w.id === this.workoutId());
    return idx >= 0 && idx + 1 < list.length ? list[idx + 1] : null;
  });
  /** Newer workout than the current one, or null when this is the newest. */
  nextWorkout = computed<Workout | null>(() => {
    const list = this.workoutList();
    const idx = list.findIndex((w) => w.id === this.workoutId());
    return idx > 0 ? list[idx - 1] : null;
  });

  currentTime = signal<Date>(new Date());
  private timerInterval: ReturnType<typeof setInterval> | null = null;

  isEditingCompleted = signal<boolean>(false);
  isPlanned = computed<boolean>(() => {
    const w = this.workout();
    return w?.status === 'PLANNED';
  });
  isReadOnly = computed<boolean>(() => {
    const w = this.workout();
    return w?.status === 'COMPLETED' && !this.isEditingCompleted();
  });

  isEditingTitle = signal<boolean>(false);
  titleInput = '';
  isSavingTitle = signal<boolean>(false);
  isAddingSet = signal<number | null>(null);
  editingCell = signal<{ setId: number; field: SetField } | null>(null);
  savingSetId = signal<number | null>(null);
  private readonly saveSetSubscriptions = new Map<number, Subscription>();
  isDeletingSet = signal<number | null>(null);
  setToDelete = signal<WorkoutSet | null>(null);
  isDeletingExercise = signal<number | null>(null);
  exerciseToDelete = signal<WorkoutExercise | null>(null);
  editingNotesExerciseId = signal<number | null>(null);
  exerciseNotesInput = '';
  savingNotesExerciseId = signal<number | null>(null);
  isStartingTraining = signal<boolean>(false);
  isCompletingTraining = signal<boolean>(false);
  showDeleteWorkoutModal = signal<boolean>(false);
  isDeletingWorkout = signal<boolean>(false);

  /** The stopwatch that is currently counting, at most one at a time. */
  activeTimer = signal<{ setId: number; startedAtMs: number; baseSeconds: number; targetSeconds: number | null } | null>(null);
  /** Set id whose stopwatch already beeped on reaching its target - beep once, not every tick. */
  private timerTargetReachedForSetId: number | null = null;
  /** Sets whose time was typed or measured during this session. */
  private measuredDurationSetIds = signal<ReadonlySet<number>>(new Set<number>());

  editingRestExerciseId = signal<number | null>(null);
  restTimerInput = '';
  savingRestExerciseId = signal<number | null>(null);
  /** Rest countdown running after a set was marked as done. */
  restCountdown = signal<{ exerciseKey: number; endsAtMs: number; totalSeconds: number } | null>(null);
  private restCountdownTimeout: ReturnType<typeof setTimeout> | null = null;

  /** Active Screen Wake Lock sentinel keeping the mobile screen on. */
  savingWakeLockExerciseId = signal<number | null>(null);
  isWakeLockActive = signal<boolean>(false);
  private wakeLockSentinel: WakeLockSentinel | null = null;
  private readonly onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void this.syncWakeLock();
    }
  };

  ngOnInit(): void {
    this.startDurationTimer();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    this.loadWorkoutList();
    this.route.queryParamMap.subscribe((params) => {
      const idParam = params.get('workoutId');
      if (idParam) {
        const id = Number(idParam);
        this.workoutId.set(id);
        this.loadWorkout(id);
      } else {
        this.workoutId.set(null);
        this.workout.set(null);
      }
    });
  }

  /** Fetches the workout order so the user can step to the previous/next workout without leaving the page. */
  loadWorkoutList(): void {
    this.workoutService.getWorkoutList().subscribe({
      next: (workouts) => this.workoutList.set(workouts),
      error: (err) => console.warn('Could not load workout list for navigation:', err),
    });
  }

  goToWorkout(workout: Workout | null): void {
    if (!workout?.id || workout.id === this.workoutId()) return;
    this.stopTimer();
    this.skipRest();
    this.router.navigate(['/workouts/detail'], { queryParams: { workoutId: workout.id } });
  }

  goToPreviousWorkout(): void {
    this.goToWorkout(this.previousWorkout());
  }

  goToNextWorkout(): void {
    this.goToWorkout(this.nextWorkout());
  }

  ngOnDestroy(): void {
    this.stopTimer();
    this.stopDurationTimer();
    this.clearRestCountdownTimeout();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    void this.releaseWakeLock();
  }

  startDurationTimer(): void {
    if (this.timerInterval != null) return;
    this.timerInterval = setInterval(() => {
      this.currentTime.set(new Date());
      this.checkTimerTarget();
      void this.syncWakeLock();
    }, 1000);
  }

  stopDurationTimer(): void {
    if (this.timerInterval != null) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }

  getWorkoutTitle(workout: Workout | null): string {
    if (!workout) return '';
    if (
      workout.title &&
      workout.title.trim() !== '' &&
      !['Log Workout', 'New workout'].includes(workout.title)
    ) {
      return workout.title;
    }
    return `Trening #${workout.workoutNumber ?? workout.id}`;
  }

  trackingTypeOf(item: WorkoutExercise): TrackingType {
    return item.exercise?.trackingType ?? 'WEIGHT_REPS';
  }

  tracksWeight(item: WorkoutExercise): boolean {
    const type = this.trackingTypeOf(item);
    return type === 'WEIGHT_REPS' || type === 'DURATION_WEIGHT';
  }

  tracksReps(item: WorkoutExercise): boolean {
    const type = this.trackingTypeOf(item);
    return type === 'WEIGHT_REPS' || type === 'REPS_ONLY';
  }

  tracksDuration(item: WorkoutExercise): boolean {
    const type = this.trackingTypeOf(item);
    return type === 'DURATION' || type === 'DURATION_WEIGHT' || type === 'DISTANCE_DURATION';
  }

  tracksDistance(item: WorkoutExercise): boolean {
    return this.trackingTypeOf(item) === 'DISTANCE_DURATION';
  }

  /** Seconds as m:ss, or h:mm:ss once past an hour. Empty input renders as a dash. */
  formatSetDuration(seconds?: number | null): string {
    if (seconds == null) {
      return '—';
    }
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${minutes}:${String(secs).padStart(2, '0')}`;
  }

  /**
   * True once the time of this set was typed or measured in this session. A set added from a past
   * workout starts with the previous time copied into durationSeconds - that value is shown (like
   * the carried over kg x reps), but the counter must not continue from it.
   */
  private wasDurationMeasured(set: WorkoutSet): boolean {
    return set.id != null && this.measuredDurationSetIds().has(set.id);
  }

  /** Value shown in the Time cell: the live counter when running, otherwise the stored time. */
  displaySetDuration(set: WorkoutSet): string {
    const running = this.runningSeconds(set);
    return this.formatSetDuration(running ?? set.durationSeconds);
  }

  /** Prefill for the inline editor. */
  durationInputValue(set: WorkoutSet): number | string {
    return set.durationSeconds ?? '';
  }

  isTimerRunning(set: WorkoutSet): boolean {
    const timer = this.activeTimer();
    return timer != null && set.id != null && timer.setId === set.id;
  }

  /** Seconds counted so far for a running stopwatch, null when this set is not being timed. */
  runningSeconds(set: WorkoutSet): number | null {
    const timer = this.activeTimer();
    if (timer == null || set.id == null || timer.setId !== set.id) {
      return null;
    }
    const elapsed = Math.max(0, Math.floor((this.currentTime().getTime() - timer.startedAtMs) / 1000));
    return timer.baseSeconds + elapsed;
  }

  /** Starts the counter for a set, or stops it and saves the measured time. */
  toggleTimer(set: WorkoutSet): void {
    if (this.isReadOnly() || set.id == null) {
      return;
    }
    if (this.isTimerRunning(set)) {
      this.stopTimer();
      return;
    }
    // Only one stopwatch runs at a time; the previous one is saved before switching.
    this.stopTimer();
    this.timerSound.unlock();
    this.startDurationTimer();
    const resuming = this.wasDurationMeasured(set);
    this.activeTimer.set({
      setId: set.id,
      startedAtMs: Date.now(),
      // Resume a paused measurement, but never continue from the previous workout's time.
      baseSeconds: resuming ? set.durationSeconds ?? 0 : 0,
      // The time carried over from the last workout is the goal for this one: beep on reaching it.
      targetSeconds: !resuming && (set.durationSeconds ?? 0) > 0 ? set.durationSeconds! : null,
    });
    this.timerTargetReachedForSetId = null;
  }

  /** Target of the running stopwatch (previous time), or null when there is none. */
  timerTargetSeconds(set: WorkoutSet): number | null {
    const timer = this.activeTimer();
    return timer != null && set.id != null && timer.setId === set.id ? timer.targetSeconds : null;
  }

  /** True while the stopwatch runs past the previous time. */
  isTimerPastTarget(set: WorkoutSet): boolean {
    const target = this.timerTargetSeconds(set);
    const running = this.runningSeconds(set);
    return target != null && running != null && running >= target;
  }

  /** Beeps once when the running stopwatch reaches the time from the previous workout. */
  private checkTimerTarget(): void {
    const timer = this.activeTimer();
    if (timer == null || timer.targetSeconds == null || this.timerTargetReachedForSetId === timer.setId) {
      return;
    }
    const elapsed = Math.floor((this.currentTime().getTime() - timer.startedAtMs) / 1000);
    if (timer.baseSeconds + elapsed >= timer.targetSeconds) {
      this.timerTargetReachedForSetId = timer.setId;
      this.timerSound.beep();
      const set = this.findSetById(timer.setId);
      this.notificationService.showSuccess(
        `Time's up - ${this.formatSetDuration(timer.targetSeconds)} reached${set ? ` (set ${set.setNumber})` : ''}!`
      );
    }
  }

  /** Clears the measured time so the counter starts from zero again. */
  resetTimer(set: WorkoutSet): void {
    if (this.isReadOnly() || set.id == null) {
      return;
    }
    if (this.isTimerRunning(set)) {
      this.activeTimer.set(null);
    }
    this.applyDuration(set, 0);
  }

  canResetTimer(set: WorkoutSet): boolean {
    return !this.isTimerRunning(set) && (set.durationSeconds ?? 0) > 0;
  }

  /** Stops the running stopwatch (if any) and persists the elapsed time. */
  private stopTimer(): void {
    const timer = this.activeTimer();
    if (timer == null) {
      return;
    }
    const elapsed = Math.max(0, Math.floor((Date.now() - timer.startedAtMs) / 1000));
    const seconds = timer.baseSeconds + elapsed;
    this.activeTimer.set(null);

    const set = this.findSetById(timer.setId);
    if (set) {
      this.applyDuration(set, seconds);
    }
  }

  private findSetById(setId: number): WorkoutSet | null {
    const w = this.workout();
    if (!w || !w.exercises) {
      return null;
    }
    for (const exercise of w.exercises) {
      for (const set of exercise.sets || []) {
        if (set.id === setId) {
          return set;
        }
      }
    }
    return null;
  }

  private markDurationMeasured(setId: number): void {
    this.measuredDurationSetIds.update((ids) => {
      const next = new Set(ids);
      next.add(setId);
      return next;
    });
  }

  /** Stores a time for the set, keeping the UI responsive with an optimistic update. */
  private applyDuration(set: WorkoutSet, seconds: number): void {
    if (set.id == null) {
      return;
    }
    this.markDurationMeasured(set.id);
    if (seconds === set.durationSeconds) {
      return;
    }

    const previousDuration = set.durationSeconds;
    set.durationSeconds = seconds;

    this.sendSaveSet(
      {
        id: set.id,
        durationSeconds: seconds,
        status: set.isCompleted,
      },
      () => {
        set.durationSeconds = previousDuration;
      }
    );
  }

  formatSetDistance(meters?: number | null): string {
    if (meters == null) {
      return '—';
    }
    return meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${meters} m`;
  }

  /**
   * Accepts either plain seconds ("90") or a clock-style value ("1:30", "1:02:03"), because
   * typing 1:30 is the natural way to enter a minute and a half.
   */
  parseDurationInput(rawValue: string | number): number | null {
    const text = String(rawValue).trim();
    if (!text) {
      return null;
    }
    if (!text.includes(':')) {
      const seconds = Number(text);
      return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds) : null;
    }
    const parts = text.split(':').map((part) => Number(part));
    if (parts.some((part) => !Number.isFinite(part) || part < 0)) {
      return null;
    }
    const total = parts.reduce((acc, part) => acc * 60 + part, 0);
    return Math.round(total);
  }

  formatPrevious(set: WorkoutSet, item?: WorkoutExercise): string {
    if (item && this.tracksDuration(item)) {
      const parts: string[] = [];
      if (this.tracksDistance(item) && set.prevDistanceMeters != null) {
        parts.push(this.formatSetDistance(set.prevDistanceMeters));
      }
      if (set.prevDurationSeconds != null) {
        parts.push(this.formatSetDuration(set.prevDurationSeconds));
      }
      return parts.length > 0 ? parts.join(' / ') : '—';
    }
    if (set.prevWeightKg == null && set.prevReps == null) {
      return '—';
    }
    const weight = set.prevWeightKg != null ? `${set.prevWeightKg}kg` : '—';
    const reps = set.prevReps != null ? `${set.prevReps}` : '—';
    return `${weight} x ${reps}`;
  }

  getFormattedDuration(durationSeconds?: number | null): string {
    if (durationSeconds != null) {
      return this.formatSeconds(durationSeconds);
    }
    const w = this.workout();
    if (!w) return '0s';

    const isFinished = w.status === 'COMPLETED' || w.status === 'CANCELLED' || w.endTime != null;

    if (isFinished) {
      if (w.durationSeconds != null && w.durationSeconds > 0) {
        return this.formatSeconds(w.durationSeconds);
      }
      if (w.startTime && w.endTime) {
        const diff = Math.round(
          (new Date(w.endTime).getTime() - new Date(w.startTime).getTime()) / 1000
        );
        if (diff > 0) {
          return this.formatSeconds(diff);
        }
      }
      return w.durationSeconds != null ? this.formatSeconds(w.durationSeconds) : '0s';
    }

    if (this.isPlanned()) {
      return '0s';
    }

    // Active workout in progress: calculate elapsed time from startTime to current time
    if (w.startTime) {
      const nowMs = this.currentTime().getTime();
      const startMs = new Date(w.startTime).getTime();
      const diffSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
      return this.formatSeconds(diffSec);
    }

    if (w.durationSeconds != null && w.durationSeconds > 0) {
      return this.formatSeconds(w.durationSeconds);
    }

    return '0s';
  }

  formatSeconds(totalSeconds: number): string {
    const sec = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(sec / 3600);
    const minutes = Math.floor((sec % 3600) / 60);
    const remainingSeconds = sec % 60;

    if (hours > 0) {
      if (minutes > 0 && remainingSeconds > 0) {
        return `${hours}h ${minutes}m ${remainingSeconds}s`;
      }
      if (minutes > 0) {
        return `${hours}h ${minutes}m`;
      }
      if (remainingSeconds > 0) {
        return `${hours}h ${remainingSeconds}s`;
      }
      return `${hours}h`;
    }
    if (minutes > 0) {
      if (remainingSeconds > 0) {
        return `${minutes}m ${remainingSeconds}s`;
      }
      return `${minutes}m`;
    }
    return `${remainingSeconds}s`;
  }

  getTotalVolume(): number {
    const w = this.workout();
    if (!w || !w.exercises) return 0;
    let total = 0;
    for (const ex of w.exercises) {
      for (const set of ex.sets || []) {
        if (set.isCompleted && set.weightKg && set.reps) {
          total += Number(set.weightKg) * Number(set.reps);
        }
      }
    }
    return Math.round(total * 100) / 100;
  }

  getCompletedSetsCount(): number {
    const w = this.workout();
    if (!w || !w.exercises) return 0;
    let count = 0;
    for (const ex of w.exercises) {
      for (const set of ex.sets || []) {
        if (set.isCompleted) {
          count++;
        }
      }
    }
    return count;
  }

  getTotalSetsCount(): number {
    const w = this.workout();
    if (!w || !w.exercises) return 0;
    let count = 0;
    for (const ex of w.exercises) {
      count += (ex.sets || []).length;
    }
    return count;
  }

  toggleEditCompleted(): void {
    this.isEditingCompleted.update((v) => !v);
    if (!this.isEditingCompleted()) {
      this.stopEdit();
      this.cancelEditTitle();
      this.cancelEditNotes();
      this.cancelDeleteSet();
      this.cancelDeleteExercise();
      this.cancelDeleteWorkout();
    }
  }

  /** The title can be renamed at any time, also for a completed workout without entering edit mode. */
  startEditTitle(): void {
    this.titleInput = this.getWorkoutTitle(this.workout());
    this.isEditingTitle.set(true);
  }

  cancelEditTitle(): void {
    this.isEditingTitle.set(false);
  }

  saveTitle(): void {
    const newTitle = this.titleInput.trim();
    const currentWorkout = this.workout();
    if (!currentWorkout || !currentWorkout.id || !newTitle) {
      return;
    }

    this.isSavingTitle.set(true);
    this.workoutService.updateWorkoutTitle(currentWorkout.id, newTitle).subscribe({
      next: (updated) => {
        this.workout.update((w) => (w ? { ...w, title: updated.title || newTitle } : null));
        this.isSavingTitle.set(false);
        this.isEditingTitle.set(false);
      },
      error: (err) => {
        console.error('Error updating title:', err);
        this.workout.update((w) => (w ? { ...w, title: newTitle } : null));
        this.isSavingTitle.set(false);
        this.isEditingTitle.set(false);
      },
    });
  }

  getExerciseKey(exercise: WorkoutExercise): number {
    return exercise.id ?? exercise.orderIndex;
  }

  isEditingNotes(exercise: WorkoutExercise): boolean {
    return this.editingNotesExerciseId() === this.getExerciseKey(exercise);
  }

  isSavingNotes(exercise: WorkoutExercise): boolean {
    return this.savingNotesExerciseId() === this.getExerciseKey(exercise);
  }

  startEditNotes(exercise: WorkoutExercise): void {
    if (this.isReadOnly()) return;
    this.exerciseNotesInput = exercise.notes || '';
    this.editingNotesExerciseId.set(this.getExerciseKey(exercise));
  }

  cancelEditNotes(): void {
    this.editingNotesExerciseId.set(null);
    this.exerciseNotesInput = '';
  }

  saveExerciseNotes(exercise: WorkoutExercise): void {
    if (this.isReadOnly()) return;
    const newNotes = this.exerciseNotesInput.trim();
    const key = this.getExerciseKey(exercise);
    this.savingNotesExerciseId.set(key);

    if (exercise.id) {
      this.workoutService.saveExerciseNotes(exercise.id, newNotes).subscribe({
        next: (updatedExercise) => {
          this.updateLocalExerciseNotes(exercise, updatedExercise?.notes ?? newNotes);
          this.savingNotesExerciseId.set(null);
          this.editingNotesExerciseId.set(null);
        },
        error: (err) => {
          console.error('Error saving exercise notes:', err);
          this.updateLocalExerciseNotes(exercise, newNotes);
          this.savingNotesExerciseId.set(null);
          this.editingNotesExerciseId.set(null);
        },
      });
    } else {
      this.updateLocalExerciseNotes(exercise, newNotes);
      this.savingNotesExerciseId.set(null);
      this.editingNotesExerciseId.set(null);
    }
  }

  private updateLocalExerciseNotes(exercise: WorkoutExercise, notes: string): void {
    this.workout.update((w) => {
      if (!w || !w.exercises) return w;
      const key = this.getExerciseKey(exercise);
      const updatedExercises = w.exercises.map((ex) => {
        if (this.getExerciseKey(ex) === key) {
          return { ...ex, notes: notes || null };
        }
        return ex;
      });
      return { ...w, exercises: updatedExercises };
    });
  }

  // --- Rest time per exercise -------------------------------------------------------------

  /** Rest time as m:ss, falling back to the 90s the API uses when nothing is stored. */
  formatRestTimer(seconds?: number | null): string {
    return this.formatSetDuration(seconds ?? DEFAULT_REST_SECONDS);
  }

  isEditingRestTimer(exercise: WorkoutExercise): boolean {
    return this.editingRestExerciseId() === this.getExerciseKey(exercise);
  }

  isSavingRestTimer(exercise: WorkoutExercise): boolean {
    return this.savingRestExerciseId() === this.getExerciseKey(exercise);
  }

  startEditRestTimer(exercise: WorkoutExercise): void {
    if (this.isReadOnly()) return;
    this.restTimerInput = String(exercise.restTimerSeconds ?? DEFAULT_REST_SECONDS);
    this.editingRestExerciseId.set(this.getExerciseKey(exercise));
  }

  cancelEditRestTimer(): void {
    this.editingRestExerciseId.set(null);
    this.restTimerInput = '';
  }

  /**
   * Saves the rest time of this exercise. The API copies the value into the next workout that uses
   * the same exercise, so changing it once is enough.
   */
  saveRestTimer(exercise: WorkoutExercise, rawValue: string | number): void {
    if (this.isReadOnly()) return;

    const seconds = this.parseDurationInput(rawValue);
    if (seconds === null || seconds < 0 || seconds === exercise.restTimerSeconds) {
      this.cancelEditRestTimer();
      return;
    }

    if (!exercise.id) {
      this.updateLocalExerciseRestTimer(exercise, seconds);
      this.cancelEditRestTimer();
      return;
    }

    this.savingRestExerciseId.set(this.getExerciseKey(exercise));
    this.workoutService.saveExerciseRestTimer(exercise.id, seconds).subscribe({
      next: (updatedExercise) => {
        this.updateLocalExerciseRestTimer(exercise, updatedExercise?.restTimerSeconds ?? seconds);
        this.savingRestExerciseId.set(null);
        this.cancelEditRestTimer();
      },
      error: (err) => {
        console.error('Error saving rest timer:', err);
        this.notificationService.showError('Failed to save the rest time. Please try again.');
        this.savingRestExerciseId.set(null);
        this.cancelEditRestTimer();
      },
    });
  }

  private updateLocalExerciseRestTimer(exercise: WorkoutExercise, seconds: number): void {
    this.workout.update((w) => {
      if (!w || !w.exercises) return w;
      const key = this.getExerciseKey(exercise);
      const updatedExercises = w.exercises.map((ex) =>
        this.getExerciseKey(ex) === key ? { ...ex, restTimerSeconds: seconds } : ex
      );
      return { ...w, exercises: updatedExercises };
    });
    exercise.restTimerSeconds = seconds;
  }

  // --- Rest countdown ---------------------------------------------------------------------

  isResting(exercise: WorkoutExercise): boolean {
    const countdown = this.restCountdown();
    return countdown != null && countdown.exerciseKey === this.getExerciseKey(exercise);
  }

  /**
   * Seconds left of the rest period, or null when this exercise is not resting. Once the break
   * is over the value goes negative and keeps counting - the overtime shows how late the next
   * set is, until it is ticked off or the rest is skipped.
   */
  restRemainingSeconds(exercise: WorkoutExercise): number | null {
    const countdown = this.restCountdown();
    if (countdown == null || countdown.exerciseKey !== this.getExerciseKey(exercise)) {
      return null;
    }
    return Math.ceil((countdown.endsAtMs - this.currentTime().getTime()) / 1000);
  }

  /** True when the planned rest has elapsed and the timer is counting overtime. */
  isRestOvertime(exercise: WorkoutExercise): boolean {
    const remaining = this.restRemainingSeconds(exercise);
    return remaining != null && remaining < 0;
  }

  /** Remaining rest as m:ss, with a leading minus once in overtime (e.g. "-0:15"). */
  formatRestRemaining(exercise: WorkoutExercise): string {
    const remaining = this.restRemainingSeconds(exercise);
    if (remaining == null) return '';
    return remaining < 0
      ? `-${this.formatSetDuration(-remaining)}`
      : this.formatSetDuration(remaining);
  }

  /** Starts counting the break after a set has been checked off. */
  startRestCountdown(exercise: WorkoutExercise): void {
    const seconds = exercise.restTimerSeconds ?? 0;
    if (this.isReadOnly() || seconds <= 0) {
      return;
    }

    this.clearRestCountdownTimeout();
    this.timerSound.unlock();
    this.startDurationTimer();
    this.restCountdown.set({
      exerciseKey: this.getExerciseKey(exercise),
      endsAtMs: Date.now() + seconds * 1000,
      totalSeconds: seconds,
    });

    // Only notify when the break ends; the badge keeps running (into negative time) so the
    // user sees how far past the planned rest they are.
    const exerciseName = exercise.exercise?.name ?? 'exercise';
    this.restCountdownTimeout = setTimeout(() => {
      this.restCountdownTimeout = null;
      this.timerSound.beep();
      this.notificationService.showSuccess(`Rest is over - ${exerciseName}, next set!`);
    }, seconds * 1000);
  }

  /** Ends the break early. */
  skipRest(): void {
    this.clearRestCountdownTimeout();
    this.restCountdown.set(null);
  }

  private clearRestCountdownTimeout(): void {
    if (this.restCountdownTimeout != null) {
      clearTimeout(this.restCountdownTimeout);
      this.restCountdownTimeout = null;
    }
  }

  isSavingWakeLock(exercise: WorkoutExercise): boolean {
    const id = exercise.exercise?.id;
    return id != null && this.savingWakeLockExerciseId() === id;
  }

  toggleExerciseWakeLock(item: WorkoutExercise): void {
    const ex = item.exercise;
    if (!ex || ex.id == null || this.isSavingWakeLock(item)) return;

    const nextValue = !Boolean(ex.wakeLockSentinel);
    this.savingWakeLockExerciseId.set(ex.id);

    this.exerciseService.updateExerciseSettings(ex.id, { wakeLockSentinel: nextValue }).subscribe({
      next: (updatedEx) => {
        this.workout.update((w) => {
          if (!w || !w.exercises) return w;
          return {
            ...w,
            exercises: w.exercises.map((we) =>
              we.exercise?.id === ex.id
                ? { ...we, exercise: { ...we.exercise, wakeLockSentinel: updatedEx.wakeLockSentinel } }
                : we
            ),
          };
        });
        this.savingWakeLockExerciseId.set(null);
        void this.syncWakeLock();
      },
      error: (err) => {
        console.error('Error updating exercise WakeLockSentinel setting:', err);
        this.savingWakeLockExerciseId.set(null);
      },
    });
  }

  private shouldKeepScreenAwake(): boolean {
    if (this.isReadOnly()) return false;
    const w = this.workout();
    if (!w || !w.exercises) return false;

    const timer = this.activeTimer();
    for (const we of w.exercises) {
      if (!we.exercise?.wakeLockSentinel) continue;
      const sets = we.sets ?? [];
      if (timer && sets.some((s) => s.id === timer.setId)) {
        return true;
      }
      if (sets.length === 0 || sets.some((s) => !s.isCompleted)) {
        return true;
      }
    }
    return false;
  }

  async syncWakeLock(): Promise<void> {
    const wantLock = this.shouldKeepScreenAwake();
    if (!wantLock) {
      await this.releaseWakeLock();
      return;
    }
    if (this.wakeLockSentinel && !this.wakeLockSentinel.released) {
      this.isWakeLockActive.set(true);
      return;
    }
    if (
      typeof navigator === 'undefined' ||
      !('wakeLock' in navigator) ||
      typeof document === 'undefined' ||
      document.visibilityState !== 'visible'
    ) {
      return;
    }
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      this.wakeLockSentinel = sentinel;
      this.isWakeLockActive.set(true);
      sentinel.addEventListener('release', () => {
        if (this.wakeLockSentinel === sentinel) {
          this.wakeLockSentinel = null;
          this.isWakeLockActive.set(false);
        }
      });
    } catch {
      // Browser may reject if battery saver is on or page is hidden; ignore silently.
    }
  }

  async releaseWakeLock(): Promise<void> {
    const sentinel = this.wakeLockSentinel;
    this.wakeLockSentinel = null;
    this.isWakeLockActive.set(false);
    if (sentinel && !sentinel.released) {
      try {
        await sentinel.release();
      } catch {
        // Ignore release errors
      }
    }
  }

  startTraining(): void {
    const w = this.workout();
    if (!w || !w.id || this.isStartingTraining()) return;

    this.isStartingTraining.set(true);
    this.workoutService.startWorkout(w.id).subscribe({
      next: (updatedWorkout) => {
        this.workout.set(updatedWorkout);
        this.isStartingTraining.set(false);
        this.startDurationTimer();
      },
      error: (err) => {
        console.error('Error starting training:', err);
        this.notificationService.showError('Failed to start training. Please try again.');
        this.isStartingTraining.set(false);
      },
    });
  }

  completeTraining(): void {
    const w = this.workout();
    if (!w || !w.id || this.isCompletingTraining()) return;

    this.stopTimer();
    this.skipRest();
    void this.releaseWakeLock();
    this.isCompletingTraining.set(true);
    this.isEditingCompleted.set(false);
    this.workoutService.completeWorkout(w.id).subscribe({
      next: (updatedWorkout) => {
        this.workout.set(updatedWorkout);
        this.isCompletingTraining.set(false);
        this.stopDurationTimer();
      },
      error: (err) => {
        console.error('Error completing training:', err);
        const now = new Date();
        let duration = w.durationSeconds ?? 0;
        if (w.startTime) {
          duration = Math.max(0, Math.floor((now.getTime() - new Date(w.startTime).getTime()) / 1000));
        }
        this.workout.update((curr) =>
          curr
            ? {
                ...curr,
                status: 'COMPLETED',
                endTime: now,
                durationSeconds: duration,
              }
            : null
        );
        this.isCompletingTraining.set(false);
        this.stopDurationTimer();
      },
    });
  }

  loadWorkout(id: number): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);
    this.isEditingCompleted.set(false);

    this.workoutService.getWorkout(id).subscribe({
      next: (workout) => {
        this.workout.set(workout);
        this.isLoading.set(false);
      },
      error: (err) => {
        console.error('Error loading workout details:', err);
        this.errorMessage.set('Failed to load workout details. Please try again.');
        this.isLoading.set(false);
      },
    });
  }

  addSet(exerciseId: number): void {
    if (this.isReadOnly()) return;
    const currentWorkout = this.workout();
    if (!currentWorkout || !currentWorkout.id || !exerciseId) {
      return;
    }

    this.isAddingSet.set(exerciseId);
    this.workoutService.addSet(currentWorkout.id, exerciseId).subscribe({
      next: (updatedWorkout) => {
        this.workout.set(updatedWorkout);
        this.isAddingSet.set(null);
      },
      error: (err) => {
        console.error('Error adding set:', err);
        this.isAddingSet.set(null);
      },
    });
  }

  isEditing(setId: number | undefined, field: SetField): boolean {
    if (!setId) return false;
    const current = this.editingCell();
    return current !== null && current.setId === setId && current.field === field;
  }

  startEdit(set: WorkoutSet, field: SetField): void {
    if (this.isReadOnly() || !set.id) return;
    this.editingCell.set({ setId: set.id, field });
    setTimeout(() => {
      const inputEl = document.getElementById(`input-${field}-${set.id}`) as HTMLInputElement;
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
      }
    });
  }

  stopEdit(): void {
    this.editingCell.set(null);
  }

  saveWeight(set: WorkoutSet, rawValue: string | number): void {
    if (this.isReadOnly() || !this.isEditing(set.id, 'weight')) {
      return;
    }
    this.stopEdit();

    const num = Number(rawValue);
    if (isNaN(num) || num < 0) {
      return;
    }

    if (num === set.weightKg) {
      return;
    }

    const previousWeight = set.weightKg;
    set.weightKg = num;

    this.sendSaveSet(
      {
        id: set.id!,
        kg: num,
        reps: set.reps,
        status: set.isCompleted,
      },
      () => {
        set.weightKg = previousWeight;
      }
    );
  }

  saveReps(set: WorkoutSet, rawValue: string | number): void {
    if (this.isReadOnly() || !this.isEditing(set.id, 'reps')) {
      return;
    }
    this.stopEdit();

    const num = Math.round(Number(rawValue));
    if (isNaN(num) || num < 0) {
      return;
    }

    if (num === set.reps) {
      return;
    }

    const previousReps = set.reps;
    set.reps = num;

    this.sendSaveSet(
      {
        id: set.id!,
        kg: set.weightKg,
        reps: num,
        status: set.isCompleted,
      },
      () => {
        set.reps = previousReps;
      }
    );
  }

  saveDuration(set: WorkoutSet, rawValue: string | number): void {
    if (this.isReadOnly() || !this.isEditing(set.id, 'duration')) {
      return;
    }
    this.stopEdit();

    const seconds = this.parseDurationInput(rawValue);
    if (seconds === null) {
      return;
    }

    this.applyDuration(set, seconds);
  }

  saveDistance(set: WorkoutSet, rawValue: string | number): void {
    if (this.isReadOnly() || !this.isEditing(set.id, 'distance')) {
      return;
    }
    this.stopEdit();

    const meters = Number(rawValue);
    if (!Number.isFinite(meters) || meters < 0 || meters === set.distanceMeters) {
      return;
    }

    const previousDistance = set.distanceMeters;
    set.distanceMeters = meters;

    this.sendSaveSet(
      {
        id: set.id!,
        distanceMeters: meters,
        status: set.isCompleted,
      },
      () => {
        set.distanceMeters = previousDistance;
      }
    );
  }

  private commitActiveEditForSet(set: WorkoutSet): void {
    const active = this.editingCell();
    if (!active || !set.id) return;

    if (active.setId !== set.id) {
      const otherEl =
        typeof document !== 'undefined'
          ? (document.getElementById(`input-${active.field}-${active.setId}`) as HTMLInputElement | null)
          : null;
      otherEl?.blur();
      return;
    }

    const inputEl =
      typeof document !== 'undefined'
        ? (document.getElementById(`input-${active.field}-${set.id}`) as HTMLInputElement | null)
        : null;
    this.stopEdit();

    if (!inputEl) return;
    const rawValue = inputEl.value;

    switch (active.field) {
      case 'reps': {
        const num = Math.round(Number(rawValue));
        if (!isNaN(num) && num >= 0) {
          set.reps = num;
        }
        break;
      }
      case 'weight': {
        const num = Number(rawValue);
        if (!isNaN(num) && num >= 0) {
          set.weightKg = num;
        }
        break;
      }
      case 'duration': {
        const seconds = this.parseDurationInput(rawValue);
        if (seconds !== null) {
          set.durationSeconds = seconds;
          this.markDurationMeasured(set.id);
        }
        break;
      }
      case 'distance': {
        const meters = Number(rawValue);
        if (Number.isFinite(meters) && meters >= 0) {
          set.distanceMeters = meters;
        }
        break;
      }
    }
  }

  sendSaveSet(request: SaveSetRequest, onRollback?: () => void): void {
    const previousSub = this.saveSetSubscriptions.get(request.id);
    if (previousSub) {
      previousSub.unsubscribe();
      this.saveSetSubscriptions.delete(request.id);
    }

    this.savingSetId.set(request.id);
    const sub = this.workoutService.saveSet(request).subscribe({
      next: (updatedSet) => {
        this.saveSetSubscriptions.delete(request.id);
        this.updateLocalSet(updatedSet);
        if (this.savingSetId() === request.id) {
          this.savingSetId.set(null);
        }
      },
      error: (err) => {
        this.saveSetSubscriptions.delete(request.id);
        console.error('Error saving set:', err);
        if (onRollback) {
          onRollback();
        }
        if (this.savingSetId() === request.id) {
          this.savingSetId.set(null);
        }
      },
    });
    this.saveSetSubscriptions.set(request.id, sub);
  }

  updateLocalSet(updatedSet: WorkoutSet): void {
    this.workout.update((currentWorkout) => {
      if (!currentWorkout || !currentWorkout.exercises) return currentWorkout;
      return {
        ...currentWorkout,
        exercises: currentWorkout.exercises.map((ex) => ({
          ...ex,
          sets: ex.sets?.map((s) => (s.id === updatedSet.id ? {
            ...s,
            ...updatedSet,
            prevWeightKg: updatedSet.prevWeightKg !== undefined && updatedSet.prevWeightKg !== null ? updatedSet.prevWeightKg : s.prevWeightKg,
            prevReps: updatedSet.prevReps !== undefined && updatedSet.prevReps !== null ? updatedSet.prevReps : s.prevReps,
            prevDurationSeconds: updatedSet.prevDurationSeconds !== undefined && updatedSet.prevDurationSeconds !== null ? updatedSet.prevDurationSeconds : s.prevDurationSeconds,
            prevDistanceMeters: updatedSet.prevDistanceMeters !== undefined && updatedSet.prevDistanceMeters !== null ? updatedSet.prevDistanceMeters : s.prevDistanceMeters,
          } : s)),
        })),
      };
    });
  }

  completeSet(set: WorkoutSet, exercise?: WorkoutExercise): void {
    if (this.isReadOnly() || !set.id) return;

    this.commitActiveEditForSet(set);

    const previousStatus = set.isCompleted;
    const newStatus = !previousStatus;

    // Finishing a set also finishes its stopwatch, so the measured time is stored.
    if (newStatus && this.isTimerRunning(set)) {
      this.stopTimer();
    }
    set.isCompleted = newStatus;

    if (exercise) {
      if (newStatus) {
        this.startRestCountdown(exercise);
      } else if (this.isResting(exercise)) {
        this.skipRest();
      }
    }

    this.sendSaveSet(
      {
        id: set.id,
        kg: set.weightKg,
        reps: set.reps,
        ...(set.durationSeconds != null ? { durationSeconds: set.durationSeconds } : {}),
        ...(set.distanceMeters != null ? { distanceMeters: set.distanceMeters } : {}),
        status: newStatus,
      },
      () => {
        set.isCompleted = previousStatus;
      }
    );
  }

  promptDeleteSet(set: WorkoutSet): void {
    if (this.isReadOnly()) return;
    this.setToDelete.set(set);
  }

  cancelDeleteSet(): void {
    this.setToDelete.set(null);
  }

  confirmDeleteSet(): void {
    const set = this.setToDelete();
    if (!set) return;
    this.setToDelete.set(null);
    this.deleteSet(set);
  }

  deleteSet(set: WorkoutSet): void {
    if (this.isReadOnly() || !set.id) return;
    if (this.isDeletingSet() === set.id) return;

    this.isDeletingSet.set(set.id);
    this.workoutService.deleteSet(set.id).subscribe({
      next: () => {
        this.workout.update((currentWorkout) => {
          if (!currentWorkout || !currentWorkout.exercises) return currentWorkout;
          return {
            ...currentWorkout,
            exercises: currentWorkout.exercises.map((ex) => {
              const remainingSets = (ex.sets || []).filter((s) => s.id !== set.id);
              const renumberedSets = remainingSets.map((s, idx) => ({
                ...s,
                setNumber: idx + 1,
              }));
              return {
                ...ex,
                sets: renumberedSets,
              };
            }),
          };
        });
        this.isDeletingSet.set(null);
      },
      error: (err) => {
        console.error('Error deleting set:', err);
        this.isDeletingSet.set(null);
      },
    });
  }

  promptDeleteExercise(exercise: WorkoutExercise): void {
    if (this.isReadOnly()) return;
    this.exerciseToDelete.set(exercise);
  }

  cancelDeleteExercise(): void {
    this.exerciseToDelete.set(null);
  }

  confirmDeleteExercise(): void {
    const exercise = this.exerciseToDelete();
    if (!exercise) return;
    this.exerciseToDelete.set(null);
    this.deleteExercise(exercise);
  }

  deleteExercise(exercise: WorkoutExercise): void {
    if (this.isReadOnly() || !exercise.id) return;
    if (this.isDeletingExercise() === exercise.id) return;

    const timer = this.activeTimer();
    if (timer && (exercise.sets || []).some((s) => s.id === timer.setId)) {
      this.activeTimer.set(null);
    }
    if (this.isResting(exercise)) {
      this.skipRest();
    }

    this.isDeletingExercise.set(exercise.id);
    this.workoutService.deleteExercise(exercise.id).subscribe({
      next: () => {
        this.workout.update((currentWorkout) => {
          if (!currentWorkout || !currentWorkout.exercises) return currentWorkout;
          const remainingExercises = currentWorkout.exercises.filter((ex) => ex.id !== exercise.id);
          const renumberedExercises = remainingExercises.map((ex, idx) => ({
            ...ex,
            orderIndex: idx + 1,
          }));
          return {
            ...currentWorkout,
            exercises: renumberedExercises,
          };
        });
        this.isDeletingExercise.set(null);
        void this.syncWakeLock();
      },
      error: (err) => {
        console.error('Error deleting exercise:', err);
        this.isDeletingExercise.set(null);
      },
    });
  }

  promptDeleteWorkout(): void {
    this.showDeleteWorkoutModal.set(true);
  }

  cancelDeleteWorkout(): void {
    this.showDeleteWorkoutModal.set(false);
  }

  confirmDeleteWorkout(): void {
    const currentWorkout = this.workout();
    if (!currentWorkout || !currentWorkout.id || this.isDeletingWorkout()) {
      return;
    }

    this.showDeleteWorkoutModal.set(false);
    this.isDeletingWorkout.set(true);

    this.workoutService.deleteWorkout(currentWorkout.id).subscribe({
      next: () => {
        this.isDeletingWorkout.set(false);
        this.router.navigate(['/workouts']);
      },
      error: (err) => {
        console.error('Error deleting workout:', err);
        this.isDeletingWorkout.set(false);
        this.errorMessage.set('Failed to delete workout. Please try again.');
      },
    });
  }
}






