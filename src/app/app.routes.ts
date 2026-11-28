import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: 'home',
    loadComponent: () =>
      import('./console/hello/hello.component').then((m) => m.HelloComponent),
  },
  {
    path: 'workouts',
    loadComponent: () =>
      import('./workout/workout-list/workout-list.component').then(
        (m) => m.WorkoutListComponent,
      ),
  },
  {
    path: 'workouts/detail',
    loadComponent: () =>
      import('./workout/workout-detail/workout-detail.component').then(
        (m) => m.WorkoutDetailComponent,
      ),
  },
  {
    path: 'exercises',
    loadComponent: () =>
      import('./exercise/exercise-list/exercise-list.component').then(
        (m) => m.ExerciseListComponent,
      ),
  },
  {
    path: 'exercises/detail',
    loadComponent: () =>
      import('./exercise/exercise-detail/exercise-detail.component').then(
        (m) => m.ExerciseDetailComponent,
      ),
  },
  {
    path: 'exercises/history',
    loadComponent: () =>
      import('./exercise/exercise-history/exercise-history.component').then(
        (m) => m.ExerciseHistoryComponent,
      ),
  },
  {
    path: 'catalog',
    loadComponent: () =>
      import('./catalog/catalog.component').then((m) => m.CatalogComponent),
  },
  {
    path: 'reports',
    loadComponent: () =>
      import('./reports/reports.component').then((m) => m.ReportsComponent),
  },
  {
    path: 'coach',
    loadComponent: () =>
      import('./coach/coach.component').then((m) => m.CoachComponent),
  },
  {
    path: 'login',
    loadComponent: () =>
      import('./auth/login/login.component').then((m) => m.LoginComponent),
  },
  { path: '', redirectTo: '/workouts', pathMatch: 'full' },
];

