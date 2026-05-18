import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    redirectTo: 'chat',
    pathMatch: 'full',
  },
  {
    path: 'chat',
    loadComponent: () =>
      import('./pages/chat/chat.component').then((m) => m.ChatComponent),
  },
  {
    path: 'board',
    loadComponent: () =>
      import('./pages/board/board.component').then((m) => m.BoardComponent),
  },
  {
    path: 'team',
    loadComponent: () =>
      import('./pages/team/team.component').then((m) => m.TeamComponent),
  },
  {
    path: 'system',
    loadComponent: () =>
      import('./pages/system/system.component').then((m) => m.SystemComponent),
  },
  {
    path: 'wiki',
    loadComponent: () =>
      import('./pages/wiki/wiki.component').then((m) => m.WikiComponent),
  },
  {
    path: 'settings',
    loadComponent: () =>
      import('./pages/settings/settings.component').then((m) => m.SettingsComponent),
  },
  {
    path: 'graph',
    loadComponent: () =>
      import('./pages/graph/graph.component').then((m) => m.GraphComponent),
  },
];
