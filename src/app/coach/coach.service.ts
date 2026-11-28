import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { BackendConfigService } from '../core/backend-config.service';
import { Workout } from '../workout/models/workout';
import {
  CoachChatRequest,
  CoachChatResponse,
  CoachProfile,
  CoachStatus,
  PlannedWorkout,
  PlanWorkoutRequest,
} from './models/coach';

@Injectable({
  providedIn: 'root',
})
export class CoachService {
  private readonly http = inject(HttpClient);
  private readonly backendConfig = inject(BackendConfigService);

  private get apiUrl(): string {
    return this.backendConfig.apiUrl();
  }

  getStatus(): Observable<CoachStatus> {
    return this.http.get<CoachStatus>(`${this.apiUrl}/coach/status`);
  }

  getProfile(): Observable<CoachProfile> {
    return this.http.get<CoachProfile>(`${this.apiUrl}/coach/profile`);
  }

  saveProfile(profile: CoachProfile): Observable<CoachProfile> {
    return this.http.put<CoachProfile>(`${this.apiUrl}/coach/profile`, profile);
  }

  planWorkout(request: PlanWorkoutRequest): Observable<PlannedWorkout> {
    return this.http.post<PlannedWorkout>(`${this.apiUrl}/coach/plan-workout`, request);
  }

  applyPlan(plan: PlannedWorkout): Observable<Workout> {
    return this.http.post<Workout>(`${this.apiUrl}/coach/apply-plan`, plan);
  }

  chat(request: CoachChatRequest): Observable<CoachChatResponse> {
    return this.http.post<CoachChatResponse>(`${this.apiUrl}/coach/chat`, request);
  }
}
