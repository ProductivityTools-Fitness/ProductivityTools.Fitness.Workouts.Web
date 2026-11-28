export interface CoachProfile {
  goal: string;
  weeklySchedule: string;
  equipmentNotes: string;
  injuriesNotes: string;
  preferredDurationMinutes: number;
  customInstructions: string;
}

export interface CoachStatus {
  configured: boolean;
  model: string;
}

export interface PlannedSet {
  weightKg: number;
  reps: number;
  durationSeconds?: number | null;
}

export interface PlannedExercise {
  exerciseId: number;
  exerciseName: string;
  targetMuscle?: string | null;
  equipmentCategory?: string | null;
  notes?: string | null;
  restTimerSeconds?: number | null;
  sets: PlannedSet[];
}

export interface CoachDebugInfo {
  model: string;
  durationMs: number;
  promptTokenCount?: number | null;
  candidatesTokenCount?: number | null;
  totalTokenCount?: number | null;
  systemInstruction: string;
  sentMessages: ChatMessage[];
  rawResponse: string;
}

export interface PlannedWorkout {
  title: string;
  coachSummary: string;
  workoutNotes?: string | null;
  exercises: PlannedExercise[];
  debug?: CoachDebugInfo | null;
}

export interface PlanWorkoutRequest {
  prompt: string;
  durationMinutes?: number;
  lookbackDays?: number;
  debug?: boolean;
}

export interface ChatMessage {
  role: 'user' | 'model';
  content: string;
}

export interface CoachChatRequest {
  message: string;
  history: ChatMessage[];
  lookbackDays?: number;
  debug?: boolean;
}

export interface CoachChatResponse {
  reply: string;
  model: string;
  debug?: CoachDebugInfo | null;
}
